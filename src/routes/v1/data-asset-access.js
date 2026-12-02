import { freeLock, waitForLock } from '#/common/helpers/mongo-lock.js'
import { isDataAssetIdentifier } from '#/domain/identifiers.js'
import { canSee } from '#/domain/permissions.js'
import { withEntityTag } from '#/json-api/entity-tags.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'
import {
  dataAssetLockName,
  findDataAsset,
  findDataAssetsByIdentifiers
} from '#/repositories/data-assets.js'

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
  const dataAsset = await findDataAsset(
    request.db,
    request.params.dataAssetIdentifier,
    options
  )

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
