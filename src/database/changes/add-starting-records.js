import { ReadPreference } from 'mongodb'

import { inOrder } from '#/common/helpers/in-order.js'
import { assertCodesExist } from '#/database/changes/starting-record-codes.js'
import {
  dataAssetDetailsOf,
  idOrThrow
} from '#/database/changes/starting-data-asset-details.js'
import { collectionNames } from '#/database/collection-names.js'
import { startingRecords } from '#/database/starting-records.js'
import { identifierAt } from '#/domain/identifiers.js'
import { madeByRoles } from '#/reference-data/internal-codes.js'
import { todayInLondon } from '#/repositories/business-dates.js'
import { addDataAsset } from '#/repositories/data-assets.js'
import { addDataService } from '#/repositories/data-services.js'
import { addDeliveryGroup } from '#/repositories/delivery-groups.js'
import { issueNextIdentifierPosition } from '#/repositories/identifier-sequences.js'
import { idToText } from '#/repositories/ids.js'
import { addInformationAsset } from '#/repositories/information-assets.js'
import { findOrAddKeyword } from '#/repositories/keywords.js'
import { addOrganisation } from '#/repositories/organisations.js'
import { caseInsensitiveQueryOptions } from '#/repositories/query-options.js'
import { SYSTEM_USER_ID } from '#/repositories/system-attributes.js'
import { supportsTransactions } from '#/repositories/transactions.js'

const NAME_FIELD = 'name'
const TITLE_FIELD = 'titleName'
const SYSTEM_CHANGE_ROLE = madeByRoles.system

async function findNamed(db, collectionName, field, name, extraFields = []) {
  const document = await db.collection(collectionName).findOne(
    { [field]: name },
    caseInsensitiveQueryOptions({
      projection: {
        _id: 1,
        systemCreatedByUserId: 1,
        ...Object.fromEntries(extraFields.map((extra) => [extra, 1]))
      },
      readPreference: ReadPreference.PRIMARY
    })
  )

  return document === null
    ? null
    : {
        id: idToText(document._id),
        createdByUserId: document.systemCreatedByUserId,
        document
      }
}

const KINDS = Object.freeze({
  [collectionNames.organisations]: 'organisation',
  [collectionNames.deliveryGroups]: 'delivery group',
  [collectionNames.dataServices]: 'data service',
  [collectionNames.informationAssets]: 'information asset',
  [collectionNames.keywords]: 'keyword',
  [collectionNames.dataAssets]: 'data asset'
})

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

async function addAll(records, nameOf, addOne) {
  const ids = await Promise.all(records.map((record) => addOne(record)))
  return new Map(
    records.map((record, position) => [nameOf(record), ids[position]])
  )
}

async function addOrganisations(context, records) {
  const ids = new Map()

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

const INFORMATION_ASSET_FIELDS = Object.freeze([
  'securityClassificationCode',
  'retentionPeriodDescription'
])

function informationAssetToLinkTo(context, fields, existing) {
  const matches = INFORMATION_ASSET_FIELDS.every(
    (field) => existing.document[field] === fields[field]
  )
  if (!matches) {
    context.logger.warn(
      `The existing information asset "${fields.name}" has a different security classification or retention period from the starting record: the starting data asset is not linked to it`
    )
    return null
  }

  logExisting(context, collectionNames.informationAssets, fields.name, existing)
  return existing.id
}

async function addOrFindInformationAsset(context, fields) {
  const { db } = context
  const find = () =>
    findNamed(
      db,
      collectionNames.informationAssets,
      NAME_FIELD,
      fields.name,
      INFORMATION_ASSET_FIELDS
    )

  const existing = await find()
  if (existing !== null) {
    return informationAssetToLinkTo(context, fields, existing)
  }

  const result = await addInformationAsset(db, fields, systemChange(context))
  if (result.added) {
    countAdded(context, collectionNames.informationAssets)
    return result.informationAsset.id
  }

  const takenMeanwhile = await find()
  if (takenMeanwhile === null) {
    throw new Error(
      `A starting record could not be added or found: ${fields.name}`
    )
  }
  return informationAssetToLinkTo(context, fields, takenMeanwhile)
}

function addInformationAssets(context, records) {
  return addAll(
    records,
    ({ name }) => name,
    (fields) => addOrFindInformationAsset(context, fields)
  )
}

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

async function addDataAssetRecord(context, spec, links) {
  const { db, logger, now } = context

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

  const { titleName, description, organisationName, ...rest } = spec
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
      keywordNames: rest.keywordNames,
      details: dataAssetDetailsOf(rest, links)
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

const WRITTEN_COLLECTIONS = Object.freeze([
  collectionNames.organisations,
  collectionNames.deliveryGroups,
  collectionNames.dataServices,
  collectionNames.informationAssets,
  collectionNames.keywords,
  collectionNames.dataAssets,
  collectionNames.dataAssetChanges
])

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
