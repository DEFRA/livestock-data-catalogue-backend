import { ReadPreference, UUID } from 'mongodb'

import { queryOptions } from '#/repositories/query-options.js'

export const SYSTEM_USER_ID = 'system'

const FIRST_REVISION = 1
const NEXT_REVISION = 1

const ALLOWED_UPDATE_OPERATORS = new Set([
  '$set',
  '$unset',
  '$inc',
  '$push',
  '$pull',
  '$addToSet'
])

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

export function createdAttributes({ userId, now }) {
  return { systemCreatedDateTime: now, systemCreatedByUserId: userId }
}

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
