import { UUID } from 'mongodb'

import { sortOrder } from '#/common/constants/database.js'
import { collectionNames } from '#/database/collection-names.js'
import { idFromText, idToText, newId } from '#/repositories/ids.js'
import { queryOptions } from '#/repositories/query-options.js'

// The change history (data model, section 3.11): one entry for each
// material change and action, written with the change itself
// (`writeWithFollowUp`). Entries are only ever added, and removed with the
// never-published draft they belong to.

function dataAssetChanges(db) {
  return db.collection(collectionNames.dataAssetChanges)
}

function assertInternalId(id) {
  if (!(id instanceof UUID)) {
    throw new TypeError("A data asset's internal ID must be a BSON UUID")
  }
}

/**
 * Adds an entry to a data asset's change history.
 * @param {import('mongodb').Db} db
 * @param {import('mongodb').UUID} dataAssetId
 * @param {object} entry from `historyEntry` in src/domain/material-changes.js
 * @param {{ session?: import('mongodb').ClientSession }} [options]
 */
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

/**
 * A new change history entry's internal ID, as text, made before it's
 * saved, so an action's response can give the entry it saved (API,
 * section 6.1).
 * @returns {string}
 */
export function newDataAssetChangeId() {
  return idToText(newId())
}

// An entry's internal ID: the one made for it, or a new one
function entryIdOf(id) {
  return id === undefined ? newId() : idFromText(id)
}

/**
 * Adds entries to a data asset's change history, in order, such as a
 * change and the return to Draft it caused (rules, section 4.1).
 * @param {import('mongodb').Db} db
 * @param {import('mongodb').UUID} dataAssetId
 * @param {object[]} entries each from `historyEntry` in
 *   src/domain/material-changes.js, with its `id` as text when it was made
 *   with `newDataAssetChangeId`
 * @param {{ session?: import('mongodb').ClientSession }} [options]
 */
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

// An entry as the routes use it: its `id`, and every internal ID in it, as
// text; dates stay Dates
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

// Newest first. `idx_dataAssetChanges_dataAssetId_systemCreatedDateTime`
// finds one data asset's entries; it has no `_id`, so MongoDB sorts them in
// memory, which one data asset's history bounds. The internal ID keeps
// entries saved in the same millisecond in one order, so pages never repeat
// or miss one
const NEWEST_FIRST = Object.freeze({
  systemCreatedDateTime: sortOrder.descending,
  _id: sortOrder.descending
})

/**
 * A page of a data asset's change history, newest first, and how many
 * entries it has (API, section 6.1). A page past the last is read as
 * empty, without asking MongoDB to skip past every entry.
 * @param {import('mongodb').Db} db
 * @param {string} dataAssetId the data asset's internal ID, as text
 * @param {{ skip: number, limit: number }} page
 * @returns {Promise<{ total: number, entries: object[] }>} each entry with
 *   its internal IDs as text and its dates as Dates
 */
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

/**
 * Removes a data asset's whole change history, when its never-published
 * draft is deleted (S05, Q26).
 * @param {import('mongodb').Db} db
 * @param {import('mongodb').UUID} dataAssetId
 * @param {{ session?: import('mongodb').ClientSession }} [options]
 */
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
