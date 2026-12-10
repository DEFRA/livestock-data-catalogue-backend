import { ReadPreference } from 'mongodb'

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
import { todayInLondon } from '#/repositories/business-dates.js'
import { addDataAsset, isTitleNameInUse } from '#/repositories/data-assets.js'
import { addDataService } from '#/repositories/data-services.js'
import { addDeliveryGroup } from '#/repositories/delivery-groups.js'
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
  const found = await Promise.all(
    lists.map(([collectionName, codes]) =>
      findKnownCodes(db, collectionName, codes)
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

// The internal ID, as text, of the record of this kind with this name,
// ignoring case, or `null`. From the primary, so a record added a moment
// ago is found
async function idOfNamed(db, collectionName, field, name) {
  const document = await db.collection(collectionName).findOne(
    { [field]: name },
    caseInsensitiveQueryOptions({
      projection: { _id: 1 },
      readPreference: ReadPreference.PRIMARY
    })
  )

  return document === null ? null : idToText(document._id)
}

function countAdded({ added }, collectionName) {
  added.set(collectionName, (added.get(collectionName) ?? 0) + 1)
}

// Finds the record by name, or adds it. `add` gives the new record's ID as
// text, or `null` if the record was refused because its name was taken
// meanwhile, in which case the record that took it is used
async function findOrAdd(context, collectionName, field, name, add) {
  const { db } = context
  const existing = await idOfNamed(db, collectionName, field, name)
  if (existing !== null) {
    return existing
  }

  const id = await add()
  if (id !== null) {
    countAdded(context, collectionName)
    return id
  }

  const takenMeanwhile = await idOfNamed(db, collectionName, field, name)
  if (takenMeanwhile === null) {
    throw new Error(`A starting record could not be added or found: ${name}`)
  }
  return takenMeanwhile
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

async function addOrganisations(context, records) {
  const ids = new Map()

  // In order: a parent comes before its children
  for await (const record of records) {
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
  }

  return ids
}

async function addDeliveryGroups(context, records, organisationIds) {
  const ids = new Map()

  for await (const { organisationName, ...fields } of records) {
    const id = await findOrAdd(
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
    ids.set(fields.name, id)
  }

  return ids
}

async function addDataServices(context, records) {
  const ids = new Map()

  for await (const fields of records) {
    const id = await findOrAdd(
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
    ids.set(fields.titleName, id)
  }

  return ids
}

async function addInformationAssets(context, records) {
  for await (const fields of records) {
    await findOrAdd(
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
  }
}

// A keyword that exists keeps its own name and language: it's linked to
async function addKeywords(context, records) {
  const ids = new Map()

  for await (const { name, languageCode } of records) {
    const existing = await idOfNamed(
      context.db,
      collectionNames.keywords,
      NAME_FIELD,
      name
    )
    if (existing !== null) {
      ids.set(name, existing)
      continue
    }

    const { added, keyword } = await findOrAddKeyword(
      context.db,
      { name, languageCode },
      systemChange(context)
    )
    if (added) {
      countAdded(context, collectionNames.keywords)
    }
    ids.set(name, keyword.id)
  }

  return ids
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

// A Draft with no governance assignments, because there is no person to
// assign, through the same repository as the API, so its identifier comes
// from the sequence, its search words and defaults are made as the API
// makes them, and its change history has one CREATED entry made by SYSTEM.
// If a data asset has the title, whoever added it, it's left as it is
async function addDataAssetRecord(context, spec, links) {
  const { db, logger, now } = context

  if (await isTitleNameInUse(db, spec.titleName)) {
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

/**
 * The one-off change that adds a set of starting records, which is
 * `startingRecords` for the service. Anything else is for tests.
 * @param {typeof startingRecords} records
 * @returns {import('#/database/one-off-changes.js').OneOffChange}
 */
export function addStartingRecordsChange(records) {
  return Object.freeze({
    name: '2026-12-add-starting-records',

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
      await addInformationAssets(context, records.informationAssets)
      const keywordIds = await addKeywords(context, records.keywords)

      for await (const spec of records.dataAssets) {
        await addDataAssetRecord(context, spec, {
          organisationIds,
          deliveryGroupIds,
          dataServiceIds,
          keywordIds
        })
      }

      logAdded(logger, context.added)
    }
  })
}

export const addStartingRecords = addStartingRecordsChange(startingRecords)
