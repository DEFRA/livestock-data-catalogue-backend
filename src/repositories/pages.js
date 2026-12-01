import {
  queryOptions,
  sortedByTitleOptions
} from '#/repositories/query-options.js'

/**
 * A page of a collection's records, by a name or title A to Z ignoring
 * case, which the field's unique case-insensitive index serves, and how
 * many records there are. A page past the last is read as empty, without
 * asking MongoDB to skip past every record.
 * @param {import('mongodb').Collection} collection
 * @param {object} page
 * @param {string} page.field the name or title to sort by, such as `name`
 * @param {Record<string, 1>} page.projection the fields to read
 * @param {number} page.skip how many records come before the page
 * @param {number} page.limit the most records the page holds
 * @returns {Promise<{ total: number, documents: object[] }>}
 */
export async function readPageByName(
  collection,
  { field, projection, skip, limit }
) {
  const total = await collection.countDocuments({}, queryOptions())

  if (skip >= total) {
    return { total, documents: [] }
  }

  const documents = await collection
    .find({}, sortedByTitleOptions(field, { projection, skip, limit }))
    .toArray()

  return { total, documents }
}
