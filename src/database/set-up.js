import { freeLock, waitForLock } from '#/common/helpers/mongo-lock.js'
import { catalogueCollections } from '#/database/catalogue-collections.js'
import { ensureCollections, ensureIndexes } from '#/database/collections.js'
import {
  applyOneOffChanges,
  oneOffChanges as defaultOneOffChanges
} from '#/database/one-off-changes.js'
import {
  ensureIdentifierSequence,
  seedReferenceValues
} from '#/database/seed.js'

export const SET_UP_LOCK_RESOURCE = 'catalogue-database-set-up'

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

export async function setUpDatabase({
  db,
  locker,
  logger,
  now = () => new Date(),
  lockWait = DEFAULT_LOCK_WAIT,
  oneOffChanges = defaultOneOffChanges
}) {
  const lock = await waitForLock(locker, SET_UP_LOCK_RESOURCE, {
    ...lockWait,
    failureMessage:
      'Could not take the database set-up lock: another instance is still setting up the database'
  })

  try {
    const fallbacks = await ensureCollections(db, catalogueCollections)
    await ensureIndexes(db, catalogueCollections)
    await seedReferenceValues(db, { logger, now: now() })
    await ensureIdentifierSequence(db)
    await applyOneOffChanges(
      { db, logger, now: now(), validatorFallbacks: fallbacks },
      oneOffChanges
    )
    logValidatorFallbacks(logger, fallbacks)
    logger.info('Database set up')
  } finally {
    await freeLock(
      lock,
      logger,
      'Could not free the database set-up lock: it expires within 2 minutes'
    )
  }
}
