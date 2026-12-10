import { MILLISECONDS_IN_A_SECOND } from '#/common/constants/time.js'
import { inOrder } from '#/common/helpers/in-order.js'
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
// - Each change must be safe to run again: start-up can stop between running
//   it and recording it, and the set-up lock isn't renewed, so a slow run
//   can overlap another instance's.
// - A change that fails stops start-up, and runs again on the next start.
// - Changes run in this order. One that needs the current validators of
//   collections declares them (`needsCurrentValidatorsOf`), and is skipped
//   until MongoDB lets the service update them (BQ7).

// All the changes together are expected to take well under the time the
// set-up lock is held. Longer is a warning
const SLOW_CHANGES_SECONDS = 30
const SLOW_CHANGES_MILLISECONDS =
  SLOW_CHANGES_SECONDS * MILLISECONDS_IN_A_SECOND

/**
 * @typedef {object} OneOffChange
 * @property {string} name unique and never changed, such as
 *   `2026-12-remove-replaced-categories`
 * @property {ReadonlyArray<string>} [needsCurrentValidatorsOf] the
 *   collections whose validators must be this release's before it runs
 * @property {(context: { db: import('mongodb').Db, logger: { info: Function, warn: Function, error: Function }, now: Date }) => Promise<void>} run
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

// Applies one change if it's due, and says how long it took in milliseconds:
// 0 for one that was already applied, or that is skipped because MongoDB
// refused to update a validator it needs (BQ7), which is warned about and
// not recorded, so it runs on a later start
async function applyIfDue(change, { db, logger, now, refused, clock }) {
  if (await isApplied(db, change.name)) {
    return 0
  }

  const stale = (change.needsCurrentValidatorsOf ?? []).filter((name) =>
    refused.has(name)
  )
  if (stale.length > 0) {
    logger.warn(
      `Skipped the one-off data change ${change.name}: MongoDB refused to update the validators of ${stale.join(', ')}, so it will be tried again on a later start`
    )
    return 0
  }

  const started = clock()
  await change.run({ db, logger, now })
  await recordApplied(db, change, now)
  const elapsed = Math.round(clock() - started)
  logger.info(`Applied the one-off data change ${change.name} in ${elapsed} ms`)
  return elapsed
}

/**
 * Runs each change whose name isn't recorded, in order, and records its
 * name when it has run. A change that fails stops the rest and is thrown,
 * unrecorded, so it runs again next time. A change that needs the current
 * validators of collections MongoDB refused to update (`validatorFallbacks`,
 * BQ7) is skipped, not recorded, and warned about once, so it runs on a
 * later start. A skipped change doesn't stop the others, so a change that
 * relies on an earlier one must check for it itself. Call it under the
 * set-up lock.
 *
 * The lock is not renewed while the changes run, so it can expire if they
 * take longer than about a minute: then another instance may start setting
 * up, and a change can run twice at once. Each change being safe to run
 * again is what guarantees nothing is added twice; the lock only narrows
 * the window. How long each takes is logged, and a warning says when they
 * all take more than 30 seconds.
 * @param {{ db: import('mongodb').Db, logger: { info: Function, warn: Function }, now: Date, validatorFallbacks?: ReadonlyArray<{ name: string }> }} context
 * @param {ReadonlyArray<OneOffChange>} [changes]
 * @param {{ clock?: () => number }} [options] the time in milliseconds, for tests
 */
export async function applyOneOffChanges(
  context,
  changes = oneOffChanges,
  { clock = () => performance.now() } = {}
) {
  const { db, logger, now, validatorFallbacks = [] } = context
  const names = changes.map(({ name }) => name)

  if (new Set(names).size !== names.length) {
    throw new Error('Every one-off data change needs its own name')
  }

  const refused = new Set(validatorFallbacks.map(({ name }) => name))

  // One at a time, in order
  const elapsed = await inOrder(changes, (change) =>
    applyIfDue(change, { db, logger, now, refused, clock })
  )
  const elapsedTotal = elapsed.reduce((total, each) => total + each, 0)

  if (elapsedTotal > SLOW_CHANGES_MILLISECONDS) {
    logger.warn(
      `The one-off data changes took ${elapsedTotal} ms, longer than the ${SLOW_CHANGES_SECONDS} seconds the set-up lock is expected to be held, and it is not renewed: another instance may have started setting up, so every change must be safe to run twice`
    )
  }
}
