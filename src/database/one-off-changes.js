import { collectionNames } from '#/database/collection-names.js'
import { addStartingRecords } from '#/database/changes/add-starting-records.js'
import { removeReplacedCategories } from '#/database/changes/remove-replaced-categories.js'
import { isDuplicateKeyOn } from '#/repositories/duplicate-keys.js'
import { newId } from '#/repositories/ids.js'
import { primaryQueryOptions } from '#/repositories/query-options.js'

// One-off data changes, applied once each at start-up (ADR 0008). CDP can't
// run one-off jobs, and "add it if missing" on every start-up would bring
// back a draft data asset a user deleted, so a change that must happen once
// is named here and recorded in `databaseChanges` when it has run.
//
// RULES:
// - Never edit or remove a change once it has run in a shared environment:
//   add a new one, with a new name.
// - Each change must be safe to run again, in case start-up stops between
//   running it and recording it.
// - A change that fails stops start-up, and runs again on the next start.
// - Changes run in this order, and each only after the one before it.

/**
 * @typedef {object} OneOffChange
 * @property {string} name unique and never changed, such as
 *   `2026-12-remove-replaced-categories`
 * @property {(context: { db: import('mongodb').Db, logger: { info: Function, warn: Function }, now: Date }) => Promise<void>} run
 */

/**
 * The changes, in order, oldest first.
 * @type {ReadonlyArray<OneOffChange>}
 */
export const oneOffChanges = Object.freeze([
  removeReplacedCategories,
  addStartingRecords
])

function databaseChanges(db) {
  return db.collection(collectionNames.databaseChanges)
}

async function isApplied(db, name) {
  const found = await databaseChanges(db).countDocuments(
    { name },
    primaryQueryOptions({ limit: 1 })
  )
  return found > 0
}

// Another instance can't be recording the same change, because set-up holds
// a lock, but a record that's already there is still not a failure
async function recordApplied(db, { name }, now) {
  try {
    await databaseChanges(db).insertOne({
      _id: newId(),
      name,
      appliedDateTime: now
    })
  } catch (error) {
    if (!isDuplicateKeyOn(error, 'name')) {
      throw error
    }
  }
}

/**
 * Runs each change whose name isn't recorded, in order, and records its
 * name when it has run. A change that fails stops the rest and is thrown,
 * unrecorded, so it runs again next time. Call it under the set-up lock.
 * @param {{ db: import('mongodb').Db, logger: { info: Function, warn: Function }, now: Date }} context
 * @param {ReadonlyArray<OneOffChange>} [changes]
 */
export async function applyOneOffChanges(context, changes = oneOffChanges) {
  const { db, logger, now } = context
  const names = changes.map(({ name }) => name)

  if (new Set(names).size !== names.length) {
    throw new Error('Every one-off data change needs its own name')
  }

  // In order: a change can rely on the ones before it
  for await (const change of changes) {
    if (await isApplied(db, change.name)) {
      continue
    }

    await change.run(context)
    await recordApplied(db, change, now)
    logger.info(`Applied the one-off data change ${change.name}`)
  }
}
