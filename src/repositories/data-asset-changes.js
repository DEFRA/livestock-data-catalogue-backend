import { UUID } from 'mongodb'

import { sortOrder } from '#/common/constants/database.js'
import { collectionNames } from '#/database/collection-names.js'
import { idFromText, idToText, newId } from '#/repositories/ids.js'
import { queryOptions } from '#/repositories/query-options.js'

function dataAssetChanges(db) {
  return db.collection(collectionNames.dataAssetChanges)
}

function assertInternalId(id) {
  if (!(id instanceof UUID)) {
    throw new TypeError("A data asset's internal ID must be a BSON UUID")
  }
}

export async function addDataAssetChange(
  db,
  dataAssetId,
  entry,
  { session } = {}
) {
  assertInternalId(dataAssetId)

  await dataAssetChanges(db).insertOne(
    { _id: newId(), dataAssetId, ...entry },
    { session }
  )
}

export function newDataAssetChangeId() {
  return idToText(newId())
}

function entryIdOf(id) {
  return id === undefined ? newId() : idFromText(id)
}

export async function addDataAssetChanges(
  db,
  dataAssetId,
  entries,
  { session } = {}
) {
  assertInternalId(dataAssetId)

  await dataAssetChanges(db).insertMany(
    entries.map(({ id, ...entry }) => ({
      _id: entryIdOf(id),
      dataAssetId,
      ...entry
    })),
    { session }
  )
}

function withIdsAsText(value) {
  if (value instanceof UUID) {
    return idToText(value)
  }
  if (Array.isArray(value)) {
    return value.map(withIdsAsText)
  }
  if (value === null || typeof value !== 'object' || value instanceof Date) {
    return value
  }
  return Object.fromEntries(
    Object.entries(value).map(([name, field]) => [name, withIdsAsText(field)])
  )
}

function toEntry({ _id, ...entry }) {
  return { id: idToText(_id), ...withIdsAsText(entry) }
}

const NEWEST_FIRST = Object.freeze({
  systemCreatedDateTime: sortOrder.descending,
  _id: sortOrder.descending
})

export async function listDataAssetChanges(db, dataAssetId, { skip, limit }) {
  const filter = { dataAssetId: idFromText(dataAssetId) }
  const total = await dataAssetChanges(db).countDocuments(
    filter,
    queryOptions()
  )

  if (skip >= total) {
    return { total, entries: [] }
  }

  const documents = await dataAssetChanges(db)
    .find(
      filter,
      queryOptions({
        projection: { dataAssetId: 0 },
        sort: NEWEST_FIRST,
        skip,
        limit
      })
    )
    .toArray()

  return { total, entries: documents.map(toEntry) }
}

export async function deleteDataAssetChanges(
  db,
  dataAssetId,
  { session } = {}
) {
  assertInternalId(dataAssetId)

  await dataAssetChanges(db).deleteMany(
    { dataAssetId },
    queryOptions({ session })
  )
}
