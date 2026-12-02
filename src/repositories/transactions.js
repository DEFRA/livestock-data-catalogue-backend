import { MongoError, ReadPreference } from 'mongodb'

import { errorLogFields } from '#/common/helpers/logging/unexpected-error.js'
import { config } from '#/config.js'
import { idToText } from '#/repositories/ids.js'

const FOLLOW_UP_FAILED =
  'A follow-up write failed after its main write was saved without a transaction, so a change history entry may be missing'

// The label MongoDB puts on an error when a commit's outcome is unknown
const UNKNOWN_COMMIT_RESULT = 'UnknownTransactionCommitResult'

// MongoDB answers `hello` from a replica set member with the set's name, and
// from a sharded cluster's router with this message. Both run multi-document
// transactions; a standalone server doesn't.
const SHARDED_CLUSTER_ROUTER = 'isdbgrid'

// A check that decides a write never sees data that could roll back (data
// model, section 6). The commit waits for a majority of members, so it has
// the same time limit as a query, rather than waiting for ever.
function transactionOptions() {
  return {
    readConcern: { level: 'majority' },
    writeConcern: { w: 'majority' },
    readPreference: ReadPreference.PRIMARY,
    maxCommitTimeMS: config.get('mongo.queryTimeoutMilliseconds')
  }
}

/**
 * Whether a transaction's commit failed without saying whether it was
 * saved, such as when a commit attempt runs past
 * `MONGO_QUERY_TIMEOUT_MILLISECONDS` or the connection drops. The writes
 * may still have been saved, so the caller must look before it reports
 * anything.
 * @param {unknown} error
 * @returns {boolean}
 */
export function isUnknownCommitOutcome(error) {
  return (
    error instanceof MongoError && error.hasErrorLabel(UNKNOWN_COMMIT_RESULT)
  )
}

/**
 * Whether the database can run multi-document transactions. CDP hasn't yet
 * said whether its MongoDB can (BQ7), so the service asks at start-up and
 * chooses how to write across documents from the answer.
 * @param {import('mongodb').Db} db
 * @returns {Promise<boolean>}
 */
export async function supportsTransactions(db) {
  const hello = await db.command({ hello: 1 })

  return (
    typeof hello.setName === 'string' || hello.msg === SHARDED_CLUSTER_ROUTER
  )
}

/**
 * Makes a main write and a follow-up write that belongs with it, such as a
 * data asset change and its change history entry (data model, section 6).
 *
 * With transactions, both are saved or neither is, except when the
 * commit's outcome is unknown: the error then has MongoDB's
 * `UnknownTransactionCommitResult` label, for example when a commit attempt
 * runs past `MONGO_QUERY_TIMEOUT_MILLISECONDS` or the connection drops, and
 * the writes may still have been saved. So a caller must never assume
 * nothing was written when this throws. Without transactions, the main
 * write is saved first, then the follow-up. If the follow-up then fails, the
 * main write stays saved, the failure is logged as an error, and
 * `followUpWritten` is false, so the caller still sends its audit event.
 *
 * Each write is given the session to pass to every MongoDB operation it
 * makes, or `undefined` without transactions. With transactions it may be
 * called again if MongoDB asks for a retry, so it must not call another
 * service. If the follow-up fails, the error log names `recordId`, the
 * internal ID of the record the follow-up belongs to, so the missing entry
 * can be found. It must be a BSON UUID: anything else throws a `TypeError`
 * before either write is made, so only an internal ID can reach the log.
 * @template T
 * @param {object} database
 * @param {import('mongodb').MongoClient} database.client
 * @param {boolean} database.transactionsSupported
 * @param {{ error: Function }} database.logger
 * @param {object} writes
 * @param {(session?: import('mongodb').ClientSession) => Promise<T>} writes.write
 * @param {(session?: import('mongodb').ClientSession, result?: T) => Promise<void>} writes.followUp
 * @param {import('mongodb').UUID} [writes.recordId] the record's internal ID
 * @param {string} [writes.followUpFailureMessage] what the error log says
 *   when the follow-up fails without a transaction, if not that a change
 *   history entry may be missing
 * @returns {Promise<{ result: T, followUpWritten: boolean }>}
 * @throws {TypeError} if `recordId` is given and isn't a BSON UUID
 */
export async function writeWithFollowUp(
  { client, transactionsSupported, logger },
  { write, followUp, recordId, followUpFailureMessage = FOLLOW_UP_FAILED }
) {
  // Checked before anything is written, so a wrong ID is a mistake found
  // at once, never a failure to log a missing follow-up later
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

/**
 * Runs reads and writes that must see one consistent database, such as a
 * check of the organisation hierarchy and the change it allows (data
 * model, section 6). With transactions, they run in one, with majority
 * reads and writes, as `writeWithFollowUp`'s do, and may run again if
 * MongoDB asks for a retry, so the work must not call another service.
 * Without transactions, it runs once, on its own. A rule that reads other
 * documents also needs a lock, because transactions only conflict when
 * they write the same document.
 * @template T
 * @param {object} database
 * @param {import('mongodb').MongoClient} database.client
 * @param {boolean} database.transactionsSupported
 * @param {(session?: import('mongodb').ClientSession) => Promise<T>} work
 *   given the session to pass to every MongoDB operation it makes, or
 *   `undefined` without transactions
 * @returns {Promise<T>}
 */
export async function inTransaction({ client, transactionsSupported }, work) {
  if (!transactionsSupported) {
    return work(undefined)
  }

  return client.withSession((session) =>
    session.withTransaction(() => work(session), transactionOptions())
  )
}
