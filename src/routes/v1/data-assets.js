import Joi from 'joi'

import { httpStatus } from '#/common/constants/http-status.js'
import { roles, everyone } from '#/common/constants/roles.js'
import { auditPersonalDataProvided } from '#/common/helpers/logging/personal-data-provided.js'
import { logRecordSaved } from '#/common/helpers/logging/record-saved.js'
import { freeLock, waitForLock } from '#/common/helpers/mongo-lock.js'
import { identifierAt, isDataAssetIdentifier } from '#/domain/identifiers.js'
import { changedMemberNames } from '#/domain/material-changes.js'
import {
  canManage,
  canSee,
  mayCreateDataAssets,
  permissionsFor,
  roleActedIn
} from '#/domain/permissions.js'
import {
  dataAssetAddress,
  dataAssetResource
} from '#/json-api/data-asset-resource.js'
import {
  isNotModified,
  matchingRevision,
  revisionMismatchError,
  withEntityTag
} from '#/json-api/entity-tags.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'
import { rateLimitKinds, rateLimitedAs } from '#/plugins/rate-limit.js'
import { publicationStates } from '#/reference-data/internal-codes.js'
import { todayInLondon } from '#/repositories/business-dates.js'
import {
  addDataAsset,
  dataAssetLockName,
  dataAssetOutcomes,
  deleteDraftDataAsset,
  findDataAsset,
  findDataAssetsByIdentifiers,
  isTitleNameInUse
} from '#/repositories/data-assets.js'
import { issueNextIdentifierPosition } from '#/repositories/identifier-sequences.js'
import {
  INCLUDE_PARAMETER,
  assertIncludesAllowed,
  includedResources,
  requestedIncludes
} from '#/routes/v1/data-asset-includes.js'
import {
  ADDRESS_PARAMETERS,
  NEW_DATA_ASSET,
  TITLE_NAME_POINTER,
  catalogueUserOf,
  newDataAssetContent
} from '#/routes/v1/data-asset-requests.js'
import { assertOrganisationExists } from '#/routes/v1/organisations.js'

const LIST_ADDRESS = '/v1/data-assets'
const DATA_ASSET_ADDRESS = `${LIST_ADDRESS}/{dataAssetIdentifier}`

// Deleting a draft takes the lock on its identifier, so a relationship to
// it can't be added at the same moment (A6). Each holds it for
// milliseconds, so waiting up to 5 seconds is plenty. A lock left by an
// instance that stopped expires within 2 minutes; until then, the delete
// fails
const IDENTIFIER_LOCK_WAIT = Object.freeze({
  attempts: 50,
  intervalMilliseconds: 100,
  failureMessage:
    "Could not take a data asset identifier's lock: another change kept it too long"
})
const IDENTIFIER_LOCK_NOT_FREED =
  "Could not free a data asset identifier's lock: it expires within 2 minutes"

// One line, and one audit event, for each data asset created or deleted,
// with only its identifier (`logRecordSaved`)
const CREATED = Object.freeze({
  record: 'dataAsset',
  action: 'data-asset-created',
  message: 'Data asset created'
})
const DELETED = Object.freeze({
  record: 'dataAsset',
  action: 'data-asset-deleted',
  message: 'Data asset deleted'
})

// What reading a data asset records in the audit stream when it gives
// people's names or email addresses (API, section 9)
const READ_WITH_PEOPLE = 'data-asset-read'

function notFoundError() {
  return jsonApiError([errorObject('NOT_FOUND')])
}

function refusedError(code, options) {
  return jsonApiError([errorObject(code, options)])
}

function databaseOf(request) {
  return {
    db: request.db,
    client: request.server.mongoClient,
    transactionsSupported: request.server.transactionsSupported,
    logger: request.logger
  }
}

// The data asset in the address, if the user can see it: anyone else gets
// 404, the same as an unknown identifier (rules, section 9)
async function visibleDataAsset(request, user, today, options) {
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

// The data assets this one relates to that the user can see (A3)
async function visibleRelatedDataAssets(request, user, dataAsset, today) {
  const identifiers = (dataAsset.relationships ?? [])
    .map(({ targetResourceIdentifier }) => targetResourceIdentifier)
    .filter(isDataAssetIdentifier)
  const related = await findDataAssetsByIdentifiers(request.db, identifiers)

  return related.filter((target) => canSee(user, target, today))
}

function dataAssetResponse(h, dataAsset, document) {
  return withEntityTag(h.response(document), dataAsset.systemRevisionNumber)
}

// S05 and A10: only a data steward, also when they're an administrator,
// who is a registered person (BQ11). Checked before the body is, so
// someone who can't create one is never told what's wrong with it
async function assertMayCreate(request, h) {
  const user = await catalogueUserOf(request, { alwaysFindPerson: true })

  if (!mayCreateDataAssets(user)) {
    throw refusedError('DATA_STEWARD_ONLY')
  }
  if (user.personId === null) {
    throw refusedError('PERSON_NOT_REGISTERED')
  }

  request.app.catalogueUser = user
  return h.continue
}

function titleNameInUseError() {
  return refusedError('TITLE_NAME_IN_USE', {
    source: { pointer: TITLE_NAME_POINTER }
  })
}

// The rules, section 5, steps 7 and 8, then the next identifier (rules,
// section 7), which is only issued for a request that will be saved
async function nextIdentifierFor(request, content) {
  await assertOrganisationExists(request.db, content.organisationId)

  if (await isTitleNameInUse(request.db, content.titleName)) {
    throw titleNameInUseError()
  }

  const position = await issueNextIdentifierPosition(request.db)

  if (position === null) {
    throw refusedError('IDENTIFIERS_EXHAUSTED')
  }

  return identifierAt(position)
}

async function createDataAsset(request, h) {
  const user = request.app.catalogueUser
  const content = newDataAssetContent(request.payload)
  const identifier = await nextIdentifierFor(request, content)
  const now = new Date()
  const today = todayInLondon(now)
  const roleCode = roleActedIn(user, { creating: true })

  const result = await addDataAsset(
    databaseOf(request),
    { identifier, ...content, stewardPersonId: user.personId, today },
    { userId: request.auth.credentials.user.id, now, roleCode }
  )

  // Someone took the title a moment ago
  if (!result.added) {
    throw titleNameInUseError()
  }

  const { dataAsset, entry } = result
  logRecordSaved(request, { ...CREATED, roleCode }, identifier, {
    memberNames: changedMemberNames(entry)
  })

  const view = {
    manages: canManage(user, dataAsset, today),
    today,
    visibleIdentifiers: new Set(),
    permissions: permissionsFor(user, dataAsset, today)
  }

  return dataAssetResponse(h, dataAsset, {
    data: dataAssetResource(dataAsset, view)
  })
    .code(httpStatus.created)
    .location(dataAssetAddress(identifier))
}

async function readDataAsset(request, h) {
  const user = await catalogueUserOf(request)
  const today = todayInLondon(new Date())
  const dataAsset = await visibleDataAsset(request, user, today)
  const manages = canManage(user, dataAsset, today)
  const includes = requestedIncludes(request.query)
  assertIncludesAllowed(request, includes, { manages })

  // Before anything is read from Microsoft Entra ID or recorded as
  // provided, because a 304 sends nothing
  if (isNotModified(request, dataAsset.systemRevisionNumber)) {
    return dataAssetResponse(h, dataAsset, null).code(httpStatus.notModified)
  }

  const visibleTargets = await visibleRelatedDataAssets(
    request,
    user,
    dataAsset,
    today
  )
  const view = {
    manages,
    today,
    visibleIdentifiers: new Set(visibleTargets.map((t) => t.identifier)),
    permissions: permissionsFor(user, dataAsset, today)
  }
  const data = dataAssetResource(dataAsset, view)

  // Hapi answers HEAD with this route and sends no body, so no one's
  // details are read or recorded as provided for it
  if (includes.length === 0 || request.method === 'head') {
    return dataAssetResponse(h, dataAsset, { data })
  }

  const { included, providedPersonIds } = await includedResources(request, {
    dataAsset,
    view,
    visibleTargets,
    includes
  })
  auditPersonalDataProvided(request, {
    action: READ_WITH_PEOPLE,
    subject: 'people',
    ids: providedPersonIds
  })

  return dataAssetResponse(h, dataAsset, { data, included })
}

// The rules, section 3: a retired data asset, or one in a state with no
// behaviour (BQ12), can't be deleted, and one that has ever been published
// "can only be deprecated or retired" (S05)
function assertNotRetired(dataAsset) {
  const state = dataAsset.publicationStateCode
  const deletable = [
    publicationStates.draft,
    publicationStates.published,
    publicationStates.deprecated
  ]

  if (!deletable.includes(state)) {
    throw refusedError('INVALID_STATE_CHANGE', {
      detail:
        state === publicationStates.retired
          ? 'A retired data asset cannot be deleted'
          : 'A data asset in this publication state cannot be deleted'
    })
  }
}

function assertNeverPublished(dataAsset) {
  if (
    dataAsset.publicationStateCode !== publicationStates.draft ||
    dataAsset.acceptanceDate !== undefined
  ) {
    throw refusedError('PUBLISHED_CANNOT_BE_DELETED')
  }
}

// D42 and A3: the error lists the linking data assets the user can see,
// and counts the others as "a data asset you do not manage"
function draftIsLinkedError({ total, linking }, user, today) {
  const dataAssetIdentifiers = linking
    .filter((dataAsset) => canSee(user, dataAsset, today))
    .map(({ identifier }) => identifier)
    .sort((first, second) => first.localeCompare(second))

  return refusedError('DRAFT_IS_LINKED', {
    meta: {
      dataAssetIdentifiers,
      otherDataAssetCount: total - dataAssetIdentifiers.length
    }
  })
}

async function deleteUnderLock(request, draft) {
  const lock = await waitForLock(
    request.locker,
    dataAssetLockName(draft.identifier),
    IDENTIFIER_LOCK_WAIT
  )

  try {
    return await deleteDraftDataAsset(databaseOf(request), draft)
  } finally {
    await freeLock(lock, request.logger, IDENTIFIER_LOCK_NOT_FREED)
  }
}

function assertDeleted(request, result, { user, today }) {
  const errorFor = {
    [dataAssetOutcomes.linked]: () => draftIsLinkedError(result, user, today),
    [dataAssetOutcomes.revisionMismatch]: () => revisionMismatchError(request),
    [dataAssetOutcomes.notFound]: notFoundError
  }[result.outcome]

  if (errorFor) {
    throw errorFor()
  }
}

async function deleteDataAsset(request, h) {
  const user = await catalogueUserOf(request)
  const today = todayInLondon(new Date())
  const dataAsset = await visibleDataAsset(request, user, today, {
    forChange: true
  })

  // In the order of the rules, section 5: who and what, the state, the
  // revision, then the story's rules
  if (!canManage(user, dataAsset, today)) {
    throw refusedError('FORBIDDEN')
  }
  assertNotRetired(dataAsset)
  const revision = matchingRevision(request, dataAsset.systemRevisionNumber)
  assertNeverPublished(dataAsset)

  const { id, identifier } = dataAsset
  const result = await deleteUnderLock(request, { id, identifier, revision })
  assertDeleted(request, result, { user, today })
  logRecordSaved(
    request,
    { ...DELETED, roleCode: roleActedIn(user) },
    identifier
  )

  return h.response().code(httpStatus.noContent)
}

const createRoute = {
  method: 'POST',
  path: LIST_ADDRESS,
  options: {
    // Every catalogue role, so the route can answer DATA_STEWARD_ONLY
    auth: { access: { scope: everyone } },
    plugins: rateLimitedAs(rateLimitKinds.changes),
    ext: { onPostAuth: { method: assertMayCreate } },
    validate: { payload: NEW_DATA_ASSET }
  },
  handler: createDataAsset
}

const readRoute = {
  method: 'GET',
  path: DATA_ASSET_ADDRESS,
  options: {
    auth: { access: { scope: everyone } },
    // Reading a data asset can give people's names, so it's limited as
    // reading people is
    plugins: rateLimitedAs(rateLimitKinds.peopleSearches),
    validate: {
      params: ADDRESS_PARAMETERS,
      query: Joi.object(INCLUDE_PARAMETER)
    }
  },
  handler: readDataAsset
}

const deleteRoute = {
  method: 'DELETE',
  path: DATA_ASSET_ADDRESS,
  options: {
    auth: { access: { scope: [roles.dataSteward, roles.administrator] } },
    plugins: rateLimitedAs(rateLimitKinds.changes),
    validate: { params: ADDRESS_PARAMETERS }
  },
  handler: deleteDataAsset
}

/**
 * The data assets API's create, read and delete (API, sections 6.1 and
 * 6.5; S05, S11). A data steward who is a registered person creates a data
 * asset as a draft, with the next identifier, and becomes its first Data
 * Steward. Everyone reads published and deprecated data assets; their
 * managers also read drafts and retired ones, and anyone else gets 404.
 * What each user is shown of the people responsible depends on whether
 * they manage it (A4). Its managers can delete a draft that has never been
 * published, unless a data asset relates to it (D42).
 */
export const dataAssetRoutes = [createRoute, readRoute, deleteRoute]
