import { collectionNames } from '#/database/collection-names.js'
import { idFromText, idToText } from '#/repositories/ids.js'
import { queryOptions } from '#/repositories/query-options.js'

// The names a data asset's change history shows for the records it links
// to by internal ID (A9): an organisation's, information asset's, delivery
// group's or data service's name, and a registered person's Entra Object
// ID, from which Microsoft Entra ID gives their name (API, section 7).

// The field that names each kind of record
const NAME_FIELDS = Object.freeze({
  [collectionNames.organisations]: 'name',
  [collectionNames.informationAssets]: 'name',
  [collectionNames.deliveryGroups]: 'name',
  [collectionNames.dataServices]: 'titleName',
  [collectionNames.people]: 'entraObjectId'
})

// Read in groups, so one `$in` never grows past this many IDs
const IDS_PER_READ = 500

function inGroups(items, size) {
  const groups = []
  for (let start = 0; start < items.length; start += size) {
    groups.push(items.slice(start, start + size))
  }
  return groups
}

async function readNames(collection, field, ids) {
  const documents = await collection
    .find(
      { _id: { $in: ids.map(idFromText) } },
      queryOptions({ projection: { [field]: 1 }, limit: ids.length })
    )
    .toArray()

  return documents.map((document) => [idToText(document._id), document[field]])
}

/**
 * The name of each of these records that exists, by its internal ID: for
 * a registered person, their Entra Object ID.
 * @param {import('mongodb').Db} db
 * @param {'organisations' | 'informationAssets' | 'deliveryGroups' | 'dataServices' | 'people'} collectionName
 * @param {Iterable<string>} ids internal IDs, as lower-case UUID text
 * @returns {Promise<Map<string, string>>}
 */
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
