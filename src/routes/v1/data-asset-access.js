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

const IDENTIFIER_LOCK_WAIT = Object.freeze({
  attempts: 50,
  intervalMilliseconds: 100,
  failureMessage:
    "Could not take a data asset identifier's lock: another change kept it too long"
})
const IDENTIFIER_LOCK_NOT_FREED =
  "Could not free a data asset identifier's lock: it expires within 2 minutes"

export function notFoundError() {
  return jsonApiError([errorObject('NOT_FOUND')])
}

export function refusedError(code, options) {
  return jsonApiError([errorObject(code, options)])
}

export function databaseOf(request) {
  return {
    db: request.db,
    client: request.server.mongoClient,
    transactionsSupported: request.server.transactionsSupported,
    logger: request.logger
  }
}

export async function visibleDataAsset(request, user, today, options) {
  const identifier = request.params.dataAssetIdentifier

  if (!isDataAssetIdentifier(identifier)) {
    throw notFoundError()
  }

  const dataAsset = await findDataAsset(request.db, identifier, options)

  if (!dataAsset || !canSee(user, dataAsset, today)) {
    throw notFoundError()
  }

  return dataAsset
}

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

export function dataAssetResponse(h, dataAsset, document) {
  return withEntityTag(h.response(document), dataAsset.systemRevisionNumber)
}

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

function retiredRefusal(dataAsset) {
  return dataAsset.publicationStateCode === publicationStates.retired
    ? refusedError('RETIRED_IS_READ_ONLY')
    : null
}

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

export function assertMayChangeDataAsset(request, h) {
  return assertMayChange(request, h, { refusalOf: managerRefusal })
}

export function assertMayAssignRoles(request, h) {
  return assertMayChange(request, h, { refusalOf: roleAssignmentRefusal })
}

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

export async function managedDataAsset(request) {
  const user = await catalogueUserOf(request)
  const today = todayInLondon(new Date())
  const dataAsset = await visibleDataAsset(request, user, today)

  if (!canManage(user, dataAsset, today)) {
    throw refusedError('FORBIDDEN')
  }
  return { user, today, dataAsset }
}
