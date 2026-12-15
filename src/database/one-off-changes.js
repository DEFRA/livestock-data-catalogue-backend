import { MILLISECONDS_IN_A_SECOND } from '#/common/constants/time.js'
import { inOrder } from '#/common/helpers/in-order.js'
import { collectionNames } from '#/database/collection-names.js'
import { addStartingRecords } from '#/database/changes/add-starting-records.js'
import { removeReplacedCategories } from '#/database/changes/remove-replaced-categories.js'
import { isDuplicateKeyOn } from '#/repositories/duplicate-keys.js'
import { newId } from '#/repositories/ids.js'
import { primaryQueryOptions } from '#/repositories/query-options.js'

const SLOW_CHANGES_SECONDS = 30
const SLOW_CHANGES_MILLISECONDS =
  SLOW_CHANGES_SECONDS * MILLISECONDS_IN_A_SECOND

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
