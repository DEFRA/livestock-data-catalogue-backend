import { collectionNames } from '#/database/collection-names.js'
import { idFromText, idToText } from '#/repositories/ids.js'
import { queryOptions } from '#/repositories/query-options.js'
import {
  SHOWN_SYSTEM_FIELDS,
  shownFieldsProjection
} from '#/repositories/shown-fields.js'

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

const MAX_READ_AT_ONCE = 50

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
