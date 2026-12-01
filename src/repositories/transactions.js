import { errorLogFields } from '#/common/helpers/logging/unexpected-error.js'
import { config } from '#/config.js'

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
    readPreference: 'primary',
    maxCommitTimeMS: config.get('mongo.queryTimeoutMilliseconds')
  }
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
 * With transactions, both are saved or neither is. Without them, the main
 * write is saved first, then the follow-up. If the follow-up then fails, the
 * main write stays saved, the failure is logged as an error, and
 * `followUpWritten` is false, so the caller still sends its audit event.
 *
 * Each write is given the session to pass to every MongoDB operation it
 * makes, or `undefined` without transactions. With transactions it may be
 * called again if MongoDB asks for a retry, so it must not call another
 * service. `logFields` go in the error log if the follow-up fails, so the
 * missing entry can be found: internal IDs only, never a person's Entra
 * Object ID, name or email address.
 * @template T
 * @param {object} database
 * @param {import('mongodb').MongoClient} database.client
 * @param {boolean} database.transactionsSupported
 * @param {{ error: Function }} database.logger
 * @param {object} writes
 * @param {(session?: import('mongodb').ClientSession) => Promise<T>} writes.write
 * @param {(session?: import('mongodb').ClientSession, result?: T) => Promise<void>} writes.followUp
 * @param {object} [writes.logFields] such as `{ dataAsset: { id } }`
 * @returns {Promise<{ result: T, followUpWritten: boolean }>}
 */
export async function writeWithFollowUp(
  { client, transactionsSupported, logger },
  { write, followUp, logFields = {} }
) {
  if (transactionsSupported) {
    return client.withSession((session) =>
      session.withTransaction(async () => {
        const result = await write(session)
        await followUp(session, result)
        return { result, followUpWritten: true }
      }, transactionOptions())
    )
  }

  const result = await write(undefined)

  try {
    await followUp(undefined, result)
    return { result, followUpWritten: true }
  } catch (error) {
    logger.error(
      { ...logFields, error: errorLogFields(error) },
      'A follow-up write failed after its main write was saved without a transaction, so a change history entry may be missing'
    )
    return { result, followUpWritten: false }
  }
}
