import Joi from 'joi'

import { httpStatus } from '#/common/constants/http-status.js'
import { roles, everyone } from '#/common/constants/roles.js'
import { auditPersonalDataProvided } from '#/common/helpers/logging/personal-data-provided.js'
import { logRecordSaved } from '#/common/helpers/logging/record-saved.js'
import { identifierAt } from '#/domain/identifiers.js'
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
  revisionMismatchError
} from '#/json-api/entity-tags.js'
import { rateLimitKinds, rateLimitedAs } from '#/plugins/rate-limit.js'
import { publicationStates } from '#/reference-data/internal-codes.js'
import { todayInLondon } from '#/repositories/business-dates.js'
import {
  addDataAsset,
  dataAssetOutcomes,
  deleteDraftDataAsset,
  isTitleNameInUse
} from '#/repositories/data-assets.js'
import { issueNextIdentifierPosition } from '#/repositories/identifier-sequences.js'
import {
  dataAssetResponse,
  databaseOf,
  notFoundError,
  refusedError,
  visibleDataAsset,
  visibleRelatedDataAssets,
  withDataAssetLock
} from '#/routes/v1/data-asset-access.js'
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

const READ_WITH_PEOPLE = 'data-asset-read'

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

function deleteUnderLock(request, draft) {
  return withDataAssetLock(request, draft.identifier, () =>
    deleteDraftDataAsset(databaseOf(request), draft)
  )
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

export const dataAssetRoutes = [createRoute, readRoute, deleteRoute]
