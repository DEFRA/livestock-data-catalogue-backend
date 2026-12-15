import { MongoError, ReadPreference } from 'mongodb'

import { errorLogFields } from '#/common/helpers/logging/unexpected-error.js'
import { config } from '#/config.js'
import { idToText } from '#/repositories/ids.js'

const FOLLOW_UP_FAILED =
  'A follow-up write failed after its main write was saved without a transaction, so a change history entry may be missing'

const UNKNOWN_COMMIT_RESULT = 'UnknownTransactionCommitResult'

const SHARDED_CLUSTER_ROUTER = 'isdbgrid'

function transactionOptions() {
  return {
    readConcern: { level: 'majority' },
    writeConcern: { w: 'majority' },
    readPreference: ReadPreference.PRIMARY,
    maxCommitTimeMS: config.get('mongo.queryTimeoutMilliseconds')
  }
}

export function isUnknownCommitOutcome(error) {
  return (
    error instanceof MongoError && error.hasErrorLabel(UNKNOWN_COMMIT_RESULT)
  )
}

export async function supportsTransactions(db) {
  const hello = await db.command({ hello: 1 })

  return (
    typeof hello.setName === 'string' || hello.msg === SHARDED_CLUSTER_ROUTER
  )
}

export async function writeWithFollowUp(
  { client, transactionsSupported, logger },
  { write, followUp, recordId, followUpFailureMessage = FOLLOW_UP_FAILED }
) {
  const record =
    recordId === undefined ? {} : { record: { id: idToText(recordId) } }

  if (transactionsSupported) {
    return client.withSession((session) =>
      session.withTransaction(async () => {
        const written = await write(session)
        await followUp(session, written)
        return { result: written, followUpWritten: true }
      }, transactionOptions())
    )
  }

  const result = await write(undefined)

  try {
    await followUp(undefined, result)
    return { result, followUpWritten: true }
  } catch (error) {
    logger.error(
      { ...record, error: errorLogFields(error) },
      followUpFailureMessage
    )
    return { result, followUpWritten: false }
  }
}

export async function inTransaction({ client, transactionsSupported }, work) {
  if (!transactionsSupported) {
    return work(undefined)
  }

  return client.withSession((session) =>
    session.withTransaction(() => work(session), transactionOptions())
  )
}
