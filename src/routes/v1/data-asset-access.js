import { freeLock, waitForLock } from '#/common/helpers/mongo-lock.js'
import { isDataAssetIdentifier } from '#/domain/identifiers.js'
import {
  canManage,
  canSee,
  roleAssignmentRefusal
} from '#/domain/permissions.js'
import { matchingRevision, withEntityTag } from '#/json-api/entity-tags.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'
import { publicationStates } from '#/reference-data/internal-codes.js'
import { todayInLondon } from '#/repositories/business-dates.js'
import {
  dataAssetLockName,
  findDataAsset,
  findDataAssetsByIdentifiers
} from '#/repositories/data-assets.js'
import { catalogueUserOf } from '#/routes/v1/data-asset-requests.js'

// What every route at a data asset's address shares: finding the data
// asset the user can see, the database a write needs, the lock on a data
// asset's identifier, and the response with the data asset's entity tag.

// Deleting a draft, and adding a relationship to a data asset, take the
// lock on its identifier, so the two can't happen at the same moment
// (A6). Each holds it for milliseconds, so waiting up to 5 seconds is
// plenty. A lock left by an instance that stopped expires within 2
// minutes; until then, the change fails
const IDENTIFIER_LOCK_WAIT = Object.freeze({
  attempts: 50,
  intervalMilliseconds: 100,
  failureMessage:
    "Could not take a data asset identifier's lock: another change kept it too long"
})
const IDENTIFIER_LOCK_NOT_FREED =
  "Could not free a data asset identifier's lock: it expires within 2 minutes"

/** 404 NOT_FOUND, for an address that doesn't exist or is hidden. */
export function notFoundError() {
  return jsonApiError([errorObject('NOT_FOUND')])
}

/**
 * An error with one of the service's error codes.
 * @param {string} code
 * @param {object} [options] as `errorObject` takes them
 */
export function refusedError(code, options) {
  return jsonApiError([errorObject(code, options)])
}

/**
 * What a write across documents needs (`writeWithFollowUp`).
 * @param {import('@hapi/hapi').Request} request
 */
export function databaseOf(request) {
  return {
    db: request.db,
    client: request.server.mongoClient,
    transactionsSupported: request.server.transactionsSupported,
    logger: request.logger
  }
}

/**
 * The data asset in the address, if the user can see it: anyone else gets
 * 404, the same as an unknown identifier (rules, section 9).
 * @param {import('@hapi/hapi').Request} request
 * @param {import('#/domain/permissions.js').CatalogueUser} user
 * @param {Date} today
 * @param {{ forChange?: boolean }} [options] as `findDataAsset` takes them
 * @returns {Promise<object>}
 */
export async function visibleDataAsset(request, user, today, options) {
  const identifier = request.params.dataAssetIdentifier

  // Checked here too, because a change looks before Hapi validates the
  // address
  if (!isDataAssetIdentifier(identifier)) {
    throw notFoundError()
  }

  const dataAsset = await findDataAsset(request.db, identifier, options)

  if (!dataAsset || !canSee(user, dataAsset, today)) {
    throw notFoundError()
  }

  return dataAsset
}

/**
 * The data assets this one relates to that the user can see (A3).
 * @param {import('@hapi/hapi').Request} request
 * @param {import('#/domain/permissions.js').CatalogueUser} user
 * @param {object} dataAsset
 * @param {Date} today
 * @returns {Promise<object[]>}
 */
export async function visibleRelatedDataAssets(
  request,
  user,
  dataAsset,
  today
) {
  const identifiers = (dataAsset.relationships ?? [])
    .map(({ targetResourceIdentifier }) => targetResourceIdentifier)
    .filter(isDataAssetIdentifier)
  const related = await findDataAssetsByIdentifiers(request.db, identifiers)

  return related.filter((target) => canSee(user, target, today))
}

/**
 * A response with the data asset's revision as its entity tag.
 * @param {import('@hapi/hapi').ResponseToolkit} h
 * @param {{ systemRevisionNumber: number }} dataAsset
 * @param {object | null} document
 */
export function dataAssetResponse(h, dataAsset, document) {
  return withEntityTag(h.response(document), dataAsset.systemRevisionNumber)
}

/**
 * Does some work while holding the lock on a data asset's identifier
 * (`dataAssetLockName`), waiting up to 5 seconds for it, and frees it
 * after, whatever happens.
 * @template T
 * @param {import('@hapi/hapi').Request} request
 * @param {string} identifier
 * @param {() => Promise<T>} work
 * @returns {Promise<T>}
 */
export async function withDataAssetLock(request, identifier, work) {
  const lock = await waitForLock(
    request.locker,
    dataAssetLockName(identifier),
    IDENTIFIER_LOCK_WAIT
  )

  try {
    return await work()
  } finally {
    await freeLock(lock, request.logger, IDENTIFIER_LOCK_NOT_FREED)
  }
}

// A retired data asset can't change at all (rules, section 3)
function retiredRefusal(dataAsset) {
  return dataAsset.publicationStateCode === publicationStates.retired
    ? refusedError('RETIRED_IS_READ_ONLY')
    : null
}

// The rules, section 5, steps 1 to 3, before the body is checked, so
// someone who can't change the data asset is never told what's wrong with
// their request: the data asset exists and the user can see it, else 404;
// `refusalOf` gives no reason they may not make this change, else 403;
// `stateRefusalOf` gives no reason its publication state stops it, else
// 409; and `If-Match` holds its revision, else 428 or 412 (A6). The user,
// today's date in London, the data asset and its revision are left in
// `request.app.dataAssetChange` for the handler
async function assertMayChange(
  request,
  h,
  { refusalOf, stateRefusalOf = retiredRefusal }
) {
  const user = await catalogueUserOf(request)
  const today = todayInLondon(new Date())
  const dataAsset = await visibleDataAsset(request, user, today, {
    forChange: true
  })

  const refusal = refusalOf(user, dataAsset, today)
  if (refusal) {
    throw refusedError(refusal)
  }
  const stateRefusal = stateRefusalOf(dataAsset)
  if (stateRefusal) {
    throw stateRefusal
  }
  const revision = matchingRevision(request, dataAsset.systemRevisionNumber)

  request.app.dataAssetChange = { user, today, dataAsset, revision }
  return h.continue
}

function managerRefusal(user, dataAsset, today) {
  return canManage(user, dataAsset, today) ? null : 'FORBIDDEN'
}

/**
 * A route extension (`onPostAuth`) for every change at a data asset's
 * address that its managers make: the rules, section 5, steps 1 to 3,
 * before the body is checked. The data asset exists and the user can see
 * it, else 404; they manage it, else 403 FORBIDDEN; it isn't retired, else
 * 409 RETIRED_IS_READ_ONLY; and `If-Match` holds its revision, else 428 or
 * 412 (A6). The user, today's date in London, the data asset and its
 * revision are left in `request.app.dataAssetChange` for the handler.
 * @param {import('@hapi/hapi').Request} request
 * @param {import('@hapi/hapi').ResponseToolkit} h
 */
export function assertMayChangeDataAsset(request, h) {
  return assertMayChange(request, h, { refusalOf: managerRefusal })
}

/**
 * A route extension (`onPostAuth`) for every change to a data asset's
 * Data Owners, Data Stewards and Data Custodians, as
 * `assertMayChangeDataAsset` checks, except that only a catalogue
 * administrator may make it (S17, Q24): a data steward who can see the
 * data asset, even its current Data Steward, gets 403
 * ASK_CATALOGUE_ADMINISTRATOR, and anyone else who can see it 403
 * FORBIDDEN. Someone who can't see it gets 404, so it's never revealed.
 * @param {import('@hapi/hapi').Request} request
 * @param {import('@hapi/hapi').ResponseToolkit} h
 */
export function assertMayAssignRoles(request, h) {
  return assertMayChange(request, h, { refusalOf: roleAssignmentRefusal })
}

/**
 * A route extension (`onPostAuth`) for an action that changes a data
 * asset's publication state (rules, section 3): checked as
 * `assertMayChangeDataAsset` checks a change, except that a state the
 * action can't start from, including retired, gets 409
 * INVALID_STATE_CHANGE, in the story's words (S11, Q26).
 * @param {(publicationStateCode: string) => string | null} refusalOf why
 *   the action can't change a data asset in this state, or `null`
 * @returns {(request: import('@hapi/hapi').Request, h: import('@hapi/hapi').ResponseToolkit) => Promise<symbol>}
 */
export function assertMayTakeAction(refusalOf) {
  return (request, h) =>
    assertMayChange(request, h, {
      refusalOf: managerRefusal,
      stateRefusalOf: ({ publicationStateCode }) =>
        invalidStateChange(refusalOf(publicationStateCode))
    })
}

function invalidStateChange(detail) {
  return detail === null
    ? null
    : refusedError('INVALID_STATE_CHANGE', { detail })
}

/**
 * The data asset in the address, for a read only its managers may make,
 * such as its publication checks or change history (API, section 6.1): a
 * data asset the user can't see gets 404, the same as an unknown one, and
 * one they can see but don't manage 403 FORBIDDEN (rules, section 2).
 * @param {import('@hapi/hapi').Request} request
 * @returns {Promise<{ user: import('#/domain/permissions.js').CatalogueUser, today: Date, dataAsset: object }>}
 */
export async function managedDataAsset(request) {
  const user = await catalogueUserOf(request)
  const today = todayInLondon(new Date())
  const dataAsset = await visibleDataAsset(request, user, today)

  if (!canManage(user, dataAsset, today)) {
    throw refusedError('FORBIDDEN')
  }
  return { user, today, dataAsset }
}
