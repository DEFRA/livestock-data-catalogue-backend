import { queryOptions } from '#/repositories/query-options.js'

// Who created seeded values: not a person (data model, section 3.10)
export const SYSTEM_USER_ID = 'system'

const FIRST_REVISION = 1
const NEXT_REVISION = 1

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

/**
 * Applies an update to a record only if it's still at the revision the user
 * last read, in one atomic step (optimistic concurrency, ADR 0003). The
 * update also records who changed the record and when, and adds 1 to its
 * revision. If someone else saved first, nothing is written.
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

  const found = await collection.countDocuments(
    { _id: id },
    queryOptions({ limit: 1, session })
  )

  return {
    outcome:
      found > 0 ? revisionOutcomes.revisionMismatch : revisionOutcomes.notFound,
    document: null
  }
}
