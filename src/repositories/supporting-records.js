import { collectionNames } from '#/database/collection-names.js'
import { idFromText, idToText } from '#/repositories/ids.js'
import { queryOptions } from '#/repositories/query-options.js'
import {
  SHOWN_SYSTEM_FIELDS,
  shownFieldsProjection
} from '#/repositories/shown-fields.js'

// Keywords, information assets and data services, which data assets and
// distributions link to by internal ID (data model, sections 3.5 to 3.7).
// Read by ID when a data asset includes them or a change links to them.
// Keywords and information assets are listed and added in their own
// repositories; data services come with B11.

// What the API shows of each: never who created or changed it
const SHOWN_FIELDS = Object.freeze({
  [collectionNames.keywords]: shownFieldsProjection([
    'name',
    'languageCode',
    'systemCreatedDateTime'
  ]),
  [collectionNames.informationAssets]: shownFieldsProjection([
    'name',
    'securityClassificationCode',
    'retentionPeriodDescription',
    ...SHOWN_SYSTEM_FIELDS
  ]),
  [collectionNames.dataServices]: shownFieldsProjection([
    'titleName',
    'description',
    'endpointReference',
    ...SHOWN_SYSTEM_FIELDS
  ])
})

// The most read at once: a data asset's 30 keywords, its 1 information
// asset, or the data services of its 50 distributions
const MAX_READ_AT_ONCE = 50

/**
 * The keywords, information assets or data services with these internal
 * IDs that exist, each read once, with their IDs as text.
 * @param {import('mongodb').Db} db
 * @param {'keywords' | 'informationAssets' | 'dataServices'} collectionName
 * @param {string[]} ids internal IDs, as lower-case UUID text, at most 50
 * @returns {Promise<object[]>}
 */
export async function findSupportingRecords(db, collectionName, ids) {
  const projection = SHOWN_FIELDS[collectionName]
  const unique = [...new Set(ids)]

  if (!projection || unique.length > MAX_READ_AT_ONCE) {
    throw new TypeError(
      `At most ${MAX_READ_AT_ONCE} keywords, information assets or data services are read at once`
    )
  }

  if (unique.length === 0) {
    return []
  }

  const documents = await db
    .collection(collectionName)
    .find(
      { _id: { $in: unique.map(idFromText) } },
      queryOptions({ projection, limit: unique.length })
    )
    .toArray()

  return documents.map(({ _id, ...fields }) => ({
    id: idToText(_id),
    ...fields
  }))
}
