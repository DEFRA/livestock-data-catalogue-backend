import {
  queryOptions,
  sortedByTitleOptions
} from '#/repositories/query-options.js'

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
