import { ReadPreference } from 'mongodb'

import { inOrder } from '#/common/helpers/in-order.js'
import { collectionNames } from '#/database/collection-names.js'
import { startingRecords } from '#/database/starting-records.js'
import { identifierAt } from '#/domain/identifiers.js'
import {
  securityClassifications,
  updateFrequencies
} from '#/reference-data/code-lists.js'
import { codesOf } from '#/reference-data/frozen-list.js'
import {
  keywordLanguageCodes,
  madeByRoles
} from '#/reference-data/internal-codes.js'
import {
  businessDateFromText,
  todayInLondon
} from '#/repositories/business-dates.js'
import { addDataAsset } from '#/repositories/data-assets.js'
import { addDataService } from '#/repositories/data-services.js'
import { addDeliveryGroup } from '#/repositories/delivery-groups.js'
import {
  newGovernanceItemId,
  toStoredCustodian
} from '#/repositories/governance-updates.js'
import { issueNextIdentifierPosition } from '#/repositories/identifier-sequences.js'
import { idFromText, idToText, newId } from '#/repositories/ids.js'
import { addInformationAsset } from '#/repositories/information-assets.js'
import { findOrAddKeyword } from '#/repositories/keywords.js'
import { addOrganisation } from '#/repositories/organisations.js'
import { findKnownCodes } from '#/repositories/reference-values.js'
import { caseInsensitiveQueryOptions } from '#/repositories/query-options.js'
import { SYSTEM_USER_ID } from '#/repositories/system-attributes.js'
import { supportsTransactions } from '#/repositories/transactions.js'

// The one-off change `2026-12-add-starting-records` (ADR 0008): adds the
// data architect's starting records (src/database/starting-records.js). A
// record is added only if no record of its kind has the same name, ignoring
// case (the same collation as the unique indexes), and one that exists,
// seeded or added by a user, is never changed and is linked to. It uses the
// same repositories as the API, so the records are made as the API makes
// them, created by `system` at revision 1.
//
// A draft data asset can be deleted by a user, with its change history, so
// this runs once and is recorded (ADR 0008): "add it if missing" on every
// start-up would bring a deleted data asset back. It's safe to run again if
// start-up stopped before it was recorded: every record is looked for by
// name first.

const NAME_FIELD = 'name'
const TITLE_FIELD = 'titleName'
const SYSTEM_CHANGE_ROLE = madeByRoles.system

// The codes each reference collection must hold, from every record that
// uses one: [collection, codes]
function codesUsedBy(records) {
  const distributions = records.dataAssets.flatMap(
    ({ distributions: listed }) => listed
  )
  const c = collectionNames
  const unique = (values) => [...new Set(values)]

  return [
    [
      c.organisationTypes,
      unique(records.organisations.map((o) => o.organisationTypeCode))
    ],
    [
      c.dataAssetTypes,
      unique(records.dataAssets.map((d) => d.dataAssetTypeCode))
    ],
    [c.domains, unique(records.dataAssets.map((d) => d.domainCode))],
    [
      c.dataAssetLifecycleStates,
      unique(records.dataAssets.map((d) => d.lifecycleStateCode))
    ],
    [c.categories, unique(records.dataAssets.flatMap((d) => d.categoryCodes))],
    [
      c.jurisdictions,
      unique(records.dataAssets.flatMap((d) => d.jurisdictionCodes))
    ],
    [
      c.distributionTypes,
      unique(distributions.map((d) => d.distributionTypeCode))
    ],
    [c.accessMethods, unique(distributions.map((d) => d.accessMethodCode))],
    [
      c.distributionFormats,
      unique(distributions.map((d) => d.distributionFormatCode))
    ]
  ]
}

// The codes held in code, not in the database
function codesHeldInCode(records) {
  return [
    [
      'securityClassifications',
      codesOf(securityClassifications),
      records.informationAssets.map((a) => a.securityClassificationCode)
    ],
    [
      'updateFrequencies',
      codesOf(updateFrequencies),
      records.dataAssets.map((d) => d.updateFrequencyCode)
    ],
    [
      'keyword languages',
      keywordLanguageCodes,
      records.keywords.map((k) => k.languageCode)
    ]
  ]
}

// Fails, before anything is added, with a clear error if a record uses a
// code the seeded lists don't have
async function assertCodesExist(db, records) {
  const missing = []

  for (const [list, known, used] of codesHeldInCode(records)) {
    for (const code of used.filter((value) => !known.includes(value))) {
      missing.push(`${list} ${code}`)
    }
  }

  const lists = codesUsedBy(records)
  // From the primary, like every other lookup in this change: the reference
  // lists were seeded a moment ago, and a secondary may not have them yet
  const found = await Promise.all(
    lists.map(([collectionName, codes]) =>
      findKnownCodes(db, collectionName, codes, { fromPrimary: true })
    )
  )
  lists.forEach(([collectionName, codes], position) => {
    for (const code of codes.filter(
      (value) => !found[position].includes(value)
    )) {
      missing.push(`${collectionName} ${code}`)
    }
  })

  if (missing.length > 0) {
    throw new Error(
      `The starting records use codes that are not in the seeded lists: ${missing.join(', ')}`
    )
  }
}

// The internal ID, as text, and who created the record of this kind with
// this name, ignoring case, or `null`. From the primary, so a record added a
// moment ago is found
async function findNamed(db, collectionName, field, name) {
  const document = await db.collection(collectionName).findOne(
    { [field]: name },
    caseInsensitiveQueryOptions({
      projection: { _id: 1, systemCreatedByUserId: 1 },
      readPreference: ReadPreference.PRIMARY
    })
  )

  return document === null
    ? null
    : {
        id: idToText(document._id),
        createdByUserId: document.systemCreatedByUserId
      }
}

// What each collection's records are called in the log
const KINDS = Object.freeze({
  [collectionNames.organisations]: 'organisation',
  [collectionNames.deliveryGroups]: 'delivery group',
  [collectionNames.dataServices]: 'data service',
  [collectionNames.informationAssets]: 'information asset',
  [collectionNames.keywords]: 'keyword',
  [collectionNames.dataAssets]: 'data asset'
})

// A starting record that already exists is never changed: it's linked to
// (or, for a data asset, skipped), and the log says so with the starting
// record's public name, never who added it. A record a user added, not one
// seeded by the service, is a warning, because it's the user's that is being
// linked to
function logExisting({ logger }, collectionName, name, existing) {
  const kind = KINDS[collectionName]
  const outcome =
    collectionName === collectionNames.dataAssets ? 'skipped' : 'linking to it'

  logger.info(`The starting ${kind} "${name}" already exists: ${outcome}`)
  if (existing.createdByUserId !== SYSTEM_USER_ID) {
    logger.warn(
      `The existing ${kind} "${name}" was added by a user, not seeded: ${outcome}`
    )
  }
}

function countAdded({ added }, collectionName) {
  added.set(collectionName, (added.get(collectionName) ?? 0) + 1)
}

// Finds the record by name, or adds it. `add` gives the new record's ID as
// text, or `null` if the record was refused because its name was taken
// meanwhile, in which case the record that took it is used
async function findOrAdd(context, collectionName, field, name, add) {
  const { db } = context
  const existing = await findNamed(db, collectionName, field, name)
  if (existing !== null) {
    logExisting(context, collectionName, name, existing)
    return existing.id
  }

  const id = await add()
  if (id !== null) {
    countAdded(context, collectionName)
    return id
  }

  const takenMeanwhile = await findNamed(db, collectionName, field, name)
  if (takenMeanwhile === null) {
    throw new Error(`A starting record could not be added or found: ${name}`)
  }
  logExisting(context, collectionName, name, takenMeanwhile)
  return takenMeanwhile.id
}

function systemChange({ now }) {
  return { userId: SYSTEM_USER_ID, now }
}

function idOrThrow(ids, name, kind) {
  const id = ids.get(name)
  if (id === undefined) {
    throw new Error(
      `A starting record links to a ${kind} that is not there: ${name}`
    )
  }
  return id
}

// Records of a kind that don't depend on each other are added together,
// and their IDs kept by name
async function addAll(records, nameOf, addOne) {
  const ids = await Promise.all(records.map((record) => addOne(record)))
  return new Map(
    records.map((record, position) => [nameOf(record), ids[position]])
  )
}

async function addOrganisations(context, records) {
  const ids = new Map()

  // One at a time, in order, because a parent must exist before its
  // children link to it
  await inOrder(records, async (record) => {
    const { parentName, ...fields } = record
    const id = await findOrAdd(
      context,
      collectionNames.organisations,
      NAME_FIELD,
      record.name,
      async () => {
        const result = await addOrganisation(
          context.db,
          {
            ...fields,
            ...(parentName !== undefined && {
              parentOrganisationId: idOrThrow(ids, parentName, 'parent')
            })
          },
          systemChange(context)
        )
        return result.added ? result.organisation.id : null
      }
    )
    ids.set(record.name, id)
  })

  return ids
}

function addDeliveryGroups(context, records, organisationIds) {
  return addAll(
    records,
    ({ name }) => name,
    ({ organisationName, ...fields }) =>
      findOrAdd(
        context,
        collectionNames.deliveryGroups,
        NAME_FIELD,
        fields.name,
        async () => {
          const result = await addDeliveryGroup(
            context.db,
            {
              ...fields,
              organisationId: idOrThrow(
                organisationIds,
                organisationName,
                'organisation'
              )
            },
            systemChange(context)
          )
          return result.added ? result.deliveryGroup.id : null
        }
      )
  )
}

function addDataServices(context, records) {
  return addAll(
    records,
    ({ titleName }) => titleName,
    (fields) =>
      findOrAdd(
        context,
        collectionNames.dataServices,
        TITLE_FIELD,
        fields.titleName,
        async () => {
          const result = await addDataService(
            context.db,
            fields,
            systemChange(context)
          )
          return result.added ? result.dataService.id : null
        }
      )
  )
}

function addInformationAssets(context, records) {
  return addAll(
    records,
    ({ name }) => name,
    (fields) =>
      findOrAdd(
        context,
        collectionNames.informationAssets,
        NAME_FIELD,
        fields.name,
        async () => {
          const result = await addInformationAsset(
            context.db,
            fields,
            systemChange(context)
          )
          return result.added ? result.informationAsset.id : null
        }
      )
  )
}

// A keyword that exists keeps its own name and language: it's linked to.
// `findOrAddKeyword` does the lookup; only when the keyword was already
// there is it read again, for who added it, which it doesn't give
async function addKeyword(context, { name, languageCode }) {
  const { added, keyword } = await findOrAddKeyword(
    context.db,
    { name, languageCode },
    systemChange(context)
  )

  if (added) {
    countAdded(context, collectionNames.keywords)
    return keyword.id
  }

  const existing = await findNamed(
    context.db,
    collectionNames.keywords,
    NAME_FIELD,
    name
  )
  if (existing === null) {
    throw new Error(`A starting record could not be added or found: ${name}`)
  }
  logExisting(context, collectionNames.keywords, name, existing)
  return keyword.id
}

function addKeywords(context, records) {
  return addAll(
    records,
    ({ name }) => name,
    (record) => addKeyword(context, record)
  )
}

function distributionOf(distribution, dataServiceIds) {
  const { dataServiceName, ...fields } = distribution

  return {
    _id: newId(),
    ...fields,
    dataServiceId: idFromText(
      idOrThrow(dataServiceIds, dataServiceName, 'data service')
    )
  }
}

// A custodian as the API stores one (`toStoredCustodian`): its own `_id`,
// the organisation's internal ID and the effective from date as the API
// stores a business date. It has no end date and isn't withdrawn (SQ2)
function custodianOf({ organisationName, effectiveFromDate }, organisationIds) {
  return toStoredCustodian({
    id: newGovernanceItemId(),
    organisationId: idOrThrow(
      organisationIds,
      organisationName,
      'organisation'
    ),
    effectiveFromDate: businessDateFromText(effectiveFromDate)
  })
}

// A Draft with no governance assignments, because there is no person to
// assign, through the same repository as the API, so its identifier comes
// from the sequence, its search words and defaults are made as the API
// makes them, and its change history has one CREATED entry made by SYSTEM.
// If a data asset has the title, whoever added it, it's left as it is
async function addDataAssetRecord(context, spec, links) {
  const { db, logger, now } = context

  // Left as it is, whoever added it, and no identifier is used
  const existing = await findNamed(
    db,
    collectionNames.dataAssets,
    TITLE_FIELD,
    spec.titleName
  )
  if (existing !== null) {
    logExisting(context, collectionNames.dataAssets, spec.titleName, existing)
    return
  }

  const position = await issueNextIdentifierPosition(db)
  if (position === null) {
    throw new Error('No data asset identifier is left for a starting record')
  }

  const {
    titleName,
    description,
    organisationName,
    deliveryGroupName,
    informationAssetName,
    validFromDate,
    custodians,
    keywordNames,
    distributions,
    ...details
  } = spec
  const database = {
    db,
    client: db.client,
    transactionsSupported: await supportsTransactions(db),
    logger
  }

  const result = await addDataAsset(
    database,
    {
      identifier: identifierAt(position),
      titleName,
      description,
      organisationId: idOrThrow(
        links.organisationIds,
        organisationName,
        'organisation'
      ),
      today: todayInLondon(now),
      keywordNames,
      details: {
        ...details,
        deliveryGroupId: idFromText(
          idOrThrow(links.deliveryGroupIds, deliveryGroupName, 'delivery group')
        ),
        informationAssetId: idFromText(
          idOrThrow(
            links.informationAssetIds,
            informationAssetName,
            'information asset'
          )
        ),
        validFromDate: businessDateFromText(validFromDate),
        custodians: custodians.map((custodian) =>
          custodianOf(custodian, links.organisationIds)
        ),
        keywordIds: keywordNames.map((name) =>
          idFromText(idOrThrow(links.keywordIds, name, 'keyword'))
        ),
        distributions: distributions.map((distribution) =>
          distributionOf(distribution, links.dataServiceIds)
        )
      }
    },
    { userId: SYSTEM_USER_ID, now, roleCode: SYSTEM_CHANGE_ROLE }
  )

  if (result.added) {
    countAdded(context, collectionNames.dataAssets)
  }
}

function logAdded(logger, added) {
  if (added.size === 0) {
    return
  }

  const counts = [...added].map(
    ([collectionName, count]) => `${count} ${collectionName}`
  )
  logger.info(`Added the starting records: ${counts.join(', ')}`)
}

// The collections the change writes to. It needs each one's validator to be
// the current release's, because a stale one can refuse what it adds: the
// data services validator before this release needed an endpoint, and the
// change history's didn't know SYSTEM. If MongoDB refused to update any of
// them (BQ7), the change is skipped and tried again on a later start
const WRITTEN_COLLECTIONS = Object.freeze([
  collectionNames.organisations,
  collectionNames.deliveryGroups,
  collectionNames.dataServices,
  collectionNames.informationAssets,
  collectionNames.keywords,
  collectionNames.dataAssets,
  collectionNames.dataAssetChanges
])

/**
 * The one-off change that adds a set of starting records, which is
 * `startingRecords` for the service. Anything else is for tests.
 * @param {typeof startingRecords} records
 * @returns {import('#/database/one-off-changes.js').OneOffChange}
 */
export function addStartingRecordsChange(records) {
  return Object.freeze({
    name: '2026-12-add-starting-records',
    needsCurrentValidatorsOf: WRITTEN_COLLECTIONS,

    async run({ db, logger, now }) {
      await assertCodesExist(db, records)

      const context = { db, logger, now, added: new Map() }
      const organisationIds = await addOrganisations(
        context,
        records.organisations
      )
      const deliveryGroupIds = await addDeliveryGroups(
        context,
        records.deliveryGroups,
        organisationIds
      )
      const dataServiceIds = await addDataServices(
        context,
        records.dataServices
      )
      const informationAssetIds = await addInformationAssets(
        context,
        records.informationAssets
      )
      const keywordIds = await addKeywords(context, records.keywords)

      // One at a time, in order: each takes the next identifier
      await inOrder(records.dataAssets, (spec) =>
        addDataAssetRecord(context, spec, {
          organisationIds,
          deliveryGroupIds,
          dataServiceIds,
          informationAssetIds,
          keywordIds
        })
      )

      logAdded(logger, context.added)
    }
  })
}

export const addStartingRecords = addStartingRecordsChange(startingRecords)
