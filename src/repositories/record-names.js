import { inGroups } from '#/common/helpers/in-groups.js'
import { collectionNames } from '#/database/collection-names.js'
import { idFromText, idToText } from '#/repositories/ids.js'
import { queryOptions } from '#/repositories/query-options.js'

const NAME_FIELDS = Object.freeze({
  [collectionNames.organisations]: 'name',
  [collectionNames.informationAssets]: 'name',
  [collectionNames.deliveryGroups]: 'name',
  [collectionNames.dataServices]: 'titleName',
  [collectionNames.people]: 'entraObjectId'
})

const IDS_PER_READ = 500

async function readNames(collection, field, ids) {
  const documents = await collection
    .find(
      { _id: { $in: ids.map(idFromText) } },
      queryOptions({ projection: { [field]: 1 }, limit: ids.length })
    )
    .toArray()

  return documents.map((document) => [idToText(document._id), document[field]])
}

export async function findRecordNames(db, collectionName, ids) {
  const field = NAME_FIELDS[collectionName]

  if (!field) {
    throw new TypeError(`${collectionName} has no names to show`)
  }

  const groups = inGroups([...new Set(ids)], IDS_PER_READ)
  const collection = db.collection(collectionName)
  const read = await Promise.all(
    groups.map((group) => readNames(collection, field, group))
  )

  return new Map(read.flat())
}
