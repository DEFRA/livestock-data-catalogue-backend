import { freeLock, waitForLock } from '#/common/helpers/mongo-lock.js'
import { catalogueCollections } from '#/database/catalogue-collections.js'
import { ensureCollections, ensureIndexes } from '#/database/collections.js'
import {
  ensureIdentifierSequence,
  seedReferenceValues
} from '#/database/seed.js'

// The `mongo-locks` resource that makes sure only one instance sets up the
// database at a time
export const SET_UP_LOCK_RESOURCE = 'catalogue-database-set-up'

// Another instance holds the lock only while it sets up, which takes
// seconds. A lock left by an instance that stopped expires after a minute,
// and MongoDB removes expired documents within another minute, so the wait
// is a little longer than both before start-up fails.
const DEFAULT_LOCK_WAIT = Object.freeze({
  attempts: 65,
  intervalMilliseconds: 2000
})

function logValidatorFallbacks(logger, fallbacks) {
  if (fallbacks.length === 0) {
    return
  }

  const collections = fallbacks
    .map(({ name, fallback }) => `${name} (${fallback})`)
    .join(', ')

  logger.warn(
    {
      event: {
        category: ['database'],
        type: ['change'],
        outcome: 'failure',
        reason: 'ERR_DATABASE_VALIDATOR_REFUSED'
      }
    },
    `MongoDB refused to set these collections' validators, so the API's validation is their only check until the permission is granted: ${collections}`
  )
}

/**
 * Sets up the catalogue's database at start-up, under a lock so only one
 * instance does it at a time: creates the collections with their
 * validators, and their indexes, then seeds the reference lists and the
 * identifier sequence. Every step can run again safely, so a second run
 * changes nothing (BD10; data model, section 7).
 * @param {object} setUp
 * @param {import('mongodb').Db} setUp.db
 * @param {import('mongo-locks').LockManager} setUp.locker
 * @param {{ info: Function, warn: Function }} setUp.logger
 * @param {() => Date} [setUp.now] the clock, for when seeded values are created
 * @param {{ attempts: number, intervalMilliseconds: number }} [setUp.lockWait]
 */
export async function setUpDatabase({
  db,
  locker,
  logger,
  now = () => new Date(),
  lockWait = DEFAULT_LOCK_WAIT
}) {
  const lock = await waitForLock(locker, SET_UP_LOCK_RESOURCE, {
    ...lockWait,
    failureMessage:
      'Could not take the database set-up lock: another instance is still setting up the database'
  })

  try {
    const fallbacks = await ensureCollections(db, catalogueCollections)
    // Indexes first, so seeding can't add a name twice ignoring case
    await ensureIndexes(db, catalogueCollections)
    await seedReferenceValues(db, { logger, now: now() })
    await ensureIdentifierSequence(db)
    logValidatorFallbacks(logger, fallbacks)
    logger.info('Database set up')
  } finally {
    // Never let failing to free the lock hide why set-up failed, if it did
    await freeLock(
      lock,
      logger,
      'Could not free the database set-up lock: it expires within 2 minutes'
    )
  }
}
