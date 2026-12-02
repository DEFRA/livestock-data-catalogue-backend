import { UUID } from 'mongodb'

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
