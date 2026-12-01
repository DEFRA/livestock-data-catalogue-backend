import { ReadPreference, UUID } from 'mongodb'

import { queryOptions } from '#/repositories/query-options.js'

// Who created seeded values: not a person (data model, section 3.10)
export const SYSTEM_USER_ID = 'system'

const FIRST_REVISION = 1
const NEXT_REVISION = 1

// The update operators a change may use. Anything else, such as `$rename`,
// is refused, so a caller can't reshape a record
const ALLOWED_UPDATE_OPERATORS = new Set([
  '$set',
  '$unset',
  '$inc',
  '$push',
  '$pull',
  '$addToSet'
])

// `_id` and the audit and revision attributes, which only
// `updateAtRevision` itself sets, so who changed a record, when and its
// revision can't be forged or removed. The search words are system
// attributes too, but the service updates them with the content
const PROTECTED_FIELDS = new Set([
  '_id',
  'systemCreatedDateTime',
  'systemCreatedByUserId',
  'systemUpdatedDateTime',
  'systemUpdatedByUserId',
  'systemRevisionNumber'
])

export const revisionOutcomes = Object.freeze({
  updated: 'UPDATED',
  notFound: 'NOT_FOUND',
  revisionMismatch: 'REVISION_MISMATCH'
})

/**
 * The system attributes of a record that's only ever created, such as a
 * keyword, a reference value or a change history entry.
 * @param {{ userId: string, now: Date }} change
 * @returns {object}
 */
export function createdAttributes({ userId, now }) {
  return { systemCreatedDateTime: now, systemCreatedByUserId: userId }
}

/**
 * The system attributes of a new record that can change: who created it
 * and when, the same as its last update, and revision 1.
 * @param {{ userId: string, now: Date }} change
 * @returns {object}
 */
export function createdAndUpdatedAttributes({ userId, now }) {
  return {
    ...createdAttributes({ userId, now }),
    systemUpdatedDateTime: now,
    systemUpdatedByUserId: userId,
    systemRevisionNumber: FIRST_REVISION
  }
}

function changesProtectedField(fields) {
  return Object.keys(fields).some((path) => {
    const [root] = path.split('.')
    return root.startsWith('$') || PROTECTED_FIELDS.has(root)
  })
}

// Routes validate what users send, but the filter and update are checked
// here too, so a value from a request can never turn the revision check
// into a query operator, or change the audit and revision attributes
function assertSafeChange({ id, revision, update }) {
  if (!(id instanceof UUID)) {
    throw new TypeError('A record ID must be a BSON UUID')
  }
  if (!Number.isInteger(revision) || revision < FIRST_REVISION) {
    throw new TypeError('A revision must be a whole number of 1 or more')
  }
  for (const [operator, fields] of Object.entries(update)) {
    if (!ALLOWED_UPDATE_OPERATORS.has(operator)) {
      throw new TypeError(`The update operator ${operator} is not allowed`)
    }
    if (changesProtectedField(fields)) {
      throw new TypeError(
        'An update cannot change the audit and revision attributes'
      )
    }
  }
}

/**
 * Applies an update to a record only if it's still at the revision the user
 * last read, in one atomic step (optimistic concurrency, ADR 0003). The
 * update also records who changed the record and when, and adds 1 to its
 * revision. If someone else saved first, nothing is written. The update may
 * only use `$set`, `$unset`, `$inc`, `$push`, `$pull` and `$addToSet`, and
 * never on `_id` or the audit and revision attributes (`systemCreated…`,
 * `systemUpdated…` and `systemRevisionNumber`): anything else throws.
 * @param {import('mongodb').Collection} collection
 * @param {object} change
 * @param {import('mongodb').UUID} change.id the record's internal ID
 * @param {number} change.revision the revision the user last read
 * @param {object} change.update a MongoDB update, such as `{ $set: { … } }`
 * @param {string} change.userId the user's Entra Object ID
 * @param {Date} change.now
 * @param {import('mongodb').ClientSession} [change.session]
 * @returns {Promise<{ outcome: string, document: object | null }>}
 */
export async function updateAtRevision(
  collection,
  { id, revision, update, userId, now, session }
) {
  assertSafeChange({ id, revision, update })

  const document = await collection.findOneAndUpdate(
    { _id: id, systemRevisionNumber: revision },
    {
      ...update,
      $set: {
        ...update.$set,
        systemUpdatedDateTime: now,
        systemUpdatedByUserId: userId
      },
      $inc: { ...update.$inc, systemRevisionNumber: NEXT_REVISION }
    },
    queryOptions({ returnDocument: 'after', session })
  )

  if (document) {
    return { outcome: revisionOutcomes.updated, document }
  }

  // From the primary, so a secondary that's behind can't report a record
  // someone else just changed as not found
  const found = await collection.countDocuments(
    { _id: id },
    queryOptions({
      limit: 1,
      session,
      readPreference: ReadPreference.PRIMARY
    })
  )

  return {
    outcome:
      found > 0 ? revisionOutcomes.revisionMismatch : revisionOutcomes.notFound,
    document: null
  }
}
