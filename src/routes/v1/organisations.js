import Joi from 'joi'

import { httpStatus } from '#/common/constants/http-status.js'
import { LOWER_CASE_UUID_PATTERN } from '#/common/constants/patterns.js'
import { everyone, roles } from '#/common/constants/roles.js'
import { freeLock, waitForLock } from '#/common/helpers/mongo-lock.js'
import { logRecordSaved } from '#/common/helpers/logging/record-saved.js'
import { collectionNames } from '#/database/collection-names.js'
import { madeByRoles } from '#/reference-data/internal-codes.js'
import { changesAnything } from '#/domain/changes.js'
import {
  changesToOrganisation,
  unknownOrganisationTypeDetail,
  wouldBeOwnAncestor
} from '#/domain/organisations.js'
import {
  changeContent,
  changedResourceDocument
} from '#/json-api/changed-resource.js'
import {
  matchingRevision,
  revisionMismatchError,
  withEntityTag
} from '#/json-api/entity-tags.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'
import {
  newResourceContent,
  newResourceDocument
} from '#/json-api/new-resource.js'
import {
  pageLinksAndMeta,
  pageQueryParameters,
  requestedPage
} from '#/json-api/pages.js'
import { linkedId, toOneRelationship } from '#/json-api/relationships.js'
import { notRemovable, requestFields } from '#/json-api/request-fields.js'
import { shownAttributes, systemMeta } from '#/json-api/resources.js'
import { rateLimitKinds, rateLimitedAs } from '#/plugins/rate-limit.js'
import {
  addOrganisation,
  changeOrganisation,
  findOrganisation,
  isNameInUse,
  listOrganisations,
  organisationExists,
  readHierarchy
} from '#/repositories/organisations.js'
import { isDuplicateKeyOn } from '#/repositories/duplicate-keys.js'
import { referenceValueExists } from '#/repositories/reference-values.js'
import { revisionOutcomes } from '#/repositories/system-attributes.js'
import { inTransaction } from '#/repositories/transactions.js'

const ORGANISATIONS = collectionNames.organisations
const ORGANISATION_TYPES = collectionNames.organisationTypes
const LIST_ADDRESS = '/v1/organisations'
const ORGANISATION_ADDRESS = `${LIST_ADDRESS}/{organisationId}`

const NAME_POINTER = '/data/attributes/name'
const PARENT_POINTER = '/data/relationships/parentOrganisation'
const TYPE_POINTER = '/data/relationships/organisationType'
const LINKED_ORGANISATION_POINTER = '/data/relationships/organisation'

const PARENT = 'parentOrganisation'
const TYPE = 'organisationType'

const HIERARCHY_LOCK = 'organisation-hierarchy'
const HIERARCHY_LOCK_WAIT = Object.freeze({
  attempts: 50,
  intervalMilliseconds: 100,
  failureMessage:
    'Could not take the organisation hierarchy lock: another change of parent kept it too long'
})
const HIERARCHY_LOCK_NOT_FREED =
  'Could not free the organisation hierarchy lock: it expires within 2 minutes'

const ruleOutcomes = Object.freeze({
  nameInUse: 'NAME_IN_USE',
  circularHierarchy: 'CIRCULAR_HIERARCHY'
})

const ATTRIBUTE_NAMES = Object.freeze([
  'name',
  'abbreviatedName',
  'description',
  'websiteReference'
])

const ADDRESS_PARAMETERS = Joi.object({
  organisationId: Joi.string().pattern(LOWER_CASE_UUID_PATTERN).required()
})

const PARENT_RELATIONSHIP = toOneRelationship(
  ORGANISATIONS,
  Joi.string().allow(''),
  { removable: true }
)
const TYPE_RELATIONSHIP = toOneRelationship(
  ORGANISATION_TYPES,
  requestFields.code
)

const NEW_ORGANISATION = newResourceDocument(
  {
    name: requestFields.name.required(),
    abbreviatedName: requestFields.name,
    description: requestFields.text,
    websiteReference: requestFields.webAddress
  },
  {
    [PARENT]: PARENT_RELATIONSHIP,
    [TYPE]: TYPE_RELATIONSHIP.required()
  }
)

const ORGANISATION_CHANGE = changedResourceDocument({
  attributes: {
    name: notRemovable(requestFields.name),
    abbreviatedName: requestFields.name.allow(null),
    description: requestFields.text.allow(null),
    websiteReference: requestFields.webAddress.allow(null)
  },
  relationships: {
    [PARENT]: PARENT_RELATIONSHIP,
    [TYPE]: TYPE_RELATIONSHIP
  }
})

function addressOf(id) {
  return `${LIST_ADDRESS}/${id}`
}

function linkage(type, id) {
  return id === undefined ? null : { type, id }
}

export function organisationResource(organisation) {
  const { id, parentOrganisationId, organisationTypeCode } = organisation

  return {
    type: ORGANISATIONS,
    id,
    attributes: shownAttributes(organisation, ATTRIBUTE_NAMES),
    relationships: {
      [PARENT]: { data: linkage(ORGANISATIONS, parentOrganisationId) },
      [TYPE]: { data: linkage(ORGANISATION_TYPES, organisationTypeCode) }
    },
    links: { self: addressOf(id) },
    meta: systemMeta(organisation)
  }
}

function organisationResponse(h, organisation) {
  return withEntityTag(
    h.response({ data: organisationResource(organisation) }),
    organisation.systemRevisionNumber
  )
}

function requestedMembers({ attributes, relationships }) {
  const parentOrganisationId = linkedId(relationships, PARENT)
  const organisationTypeCode = linkedId(relationships, TYPE)

  return {
    ...attributes,
    ...(parentOrganisationId !== undefined && { parentOrganisationId }),
    ...(organisationTypeCode !== undefined && { organisationTypeCode })
  }
}

function withoutRemovals(members) {
  return Object.fromEntries(
    Object.entries(members).filter(([, value]) => value !== null)
  )
}

function changeBy(request) {
  return { userId: request.auth.credentials.user.id, now: new Date() }
}

async function isKnownOrganisation(db, id) {
  return LOWER_CASE_UUID_PATTERN.test(id) && organisationExists(db, id)
}

export async function assertOrganisationExists(db, organisationId) {
  if (!(await isKnownOrganisation(db, organisationId))) {
    throw jsonApiError([
      errorObject('UNKNOWN_ORGANISATION', {
        source: { pointer: LINKED_ORGANISATION_POINTER }
      })
    ])
  }
}

async function unknownTypeError(db, code) {
  if (await referenceValueExists(db, ORGANISATION_TYPES, code)) {
    return null
  }
  return errorObject('UNKNOWN_CODE', {
    detail: unknownOrganisationTypeDetail(code),
    source: { pointer: TYPE_POINTER }
  })
}

async function unknownParentError(db, id) {
  if (await isKnownOrganisation(db, id)) {
    return null
  }
  return errorObject('UNKNOWN_PARENT_ORGANISATION', {
    source: { pointer: PARENT_POINTER }
  })
}

async function assertReferencesExist(
  db,
  { organisationTypeCode, parentOrganisationId }
) {
  const errors = await Promise.all([
    organisationTypeCode === undefined
      ? null
      : unknownTypeError(db, organisationTypeCode),
    parentOrganisationId === undefined
      ? null
      : unknownParentError(db, parentOrganisationId)
  ])
  const found = errors.filter(Boolean)

  if (found.length > 0) {
    throw jsonApiError(found)
  }
}

function notFoundError() {
  return jsonApiError([errorObject('NOT_FOUND')])
}

function nameInUseError() {
  return jsonApiError([
    errorObject('NAME_IN_USE', { source: { pointer: NAME_POINTER } })
  ])
}

function circularHierarchyError() {
  return jsonApiError([
    errorObject('CIRCULAR_HIERARCHY', { source: { pointer: PARENT_POINTER } })
  ])
}

const CREATED = Object.freeze({
  record: 'organisation',
  action: 'organisation-created',
  message: 'Organisation created',
  roleCode: madeByRoles.catalogueAdministrator
})
const CHANGED = Object.freeze({
  record: 'organisation',
  action: 'organisation-changed',
  message: 'Organisation changed',
  roleCode: madeByRoles.catalogueAdministrator
})

async function checkAndChange(db, change, session) {
  const { id, set } = change

  if (
    set.name !== undefined &&
    (await isNameInUse(db, set.name, { exceptId: id, session }))
  ) {
    return { outcome: ruleOutcomes.nameInUse }
  }

  if (
    set.parentOrganisationId !== undefined &&
    wouldBeOwnAncestor(
      id,
      set.parentOrganisationId,
      await readHierarchy(db, { session })
    )
  ) {
    return { outcome: ruleOutcomes.circularHierarchy }
  }

  return changeOrganisation(db, { ...change, session })
}

async function saveChange(request, change) {
  const changesParent = change.set.parentOrganisationId !== undefined
  const lock = changesParent
    ? await waitForLock(request.locker, HIERARCHY_LOCK, HIERARCHY_LOCK_WAIT)
    : null

  try {
    return await inTransaction(
      {
        client: request.server.mongoClient,
        transactionsSupported: request.server.transactionsSupported
      },
      (session) => checkAndChange(request.db, change, session)
    )
  } catch (error) {
    if (isDuplicateKeyOn(error, 'name')) {
      return { outcome: ruleOutcomes.nameInUse }
    }
    throw error
  } finally {
    if (lock) {
      await freeLock(lock, request.logger, HIERARCHY_LOCK_NOT_FREED)
    }
  }
}

function changedOrganisation(request, { outcome, organisation }) {
  const errorFor = {
    [revisionOutcomes.notFound]: notFoundError,
    [revisionOutcomes.revisionMismatch]: () => revisionMismatchError(request),
    [ruleOutcomes.nameInUse]: nameInUseError,
    [ruleOutcomes.circularHierarchy]: circularHierarchyError
  }[outcome]

  if (errorFor) {
    throw errorFor()
  }

  return organisation
}

const listRoute = {
  method: 'GET',
  path: LIST_ADDRESS,
  options: {
    auth: { access: { scope: everyone } },
    validate: { query: Joi.object(pageQueryParameters) }
  },
  handler: async (request) => {
    const page = requestedPage(request.query)
    const { total, organisations } = await listOrganisations(request.db, {
      skip: page.skip,
      limit: page.size
    })

    return {
      data: organisations.map(organisationResource),
      ...pageLinksAndMeta(LIST_ADDRESS, page, total)
    }
  }
}

const readRoute = {
  method: 'GET',
  path: ORGANISATION_ADDRESS,
  options: {
    auth: { access: { scope: everyone } },
    validate: { params: ADDRESS_PARAMETERS }
  },
  handler: async (request, h) => {
    const organisation = await findOrganisation(
      request.db,
      request.params.organisationId
    )

    if (!organisation) {
      throw notFoundError()
    }

    return organisationResponse(h, organisation)
  }
}

const createRoute = {
  method: 'POST',
  path: LIST_ADDRESS,
  options: {
    auth: { access: { scope: [roles.administrator] } },
    plugins: rateLimitedAs(rateLimitKinds.changes),
    validate: { payload: NEW_ORGANISATION }
  },
  handler: async (request, h) => {
    const members = withoutRemovals(
      requestedMembers(newResourceContent(request.payload, ORGANISATIONS))
    )
    await assertReferencesExist(request.db, members)

    const result = await addOrganisation(request.db, members, changeBy(request))

    if (!result.added) {
      throw nameInUseError()
    }

    const { organisation } = result
    logRecordSaved(request, CREATED, organisation.id)

    return organisationResponse(h, organisation)
      .code(httpStatus.created)
      .location(addressOf(organisation.id))
  }
}

const changeRoute = {
  method: 'PATCH',
  path: ORGANISATION_ADDRESS,
  options: {
    auth: { access: { scope: [roles.administrator] } },
    plugins: rateLimitedAs(rateLimitKinds.changes),
    validate: { params: ADDRESS_PARAMETERS, payload: ORGANISATION_CHANGE }
  },
  handler: async (request, h) => {
    const { organisationId } = request.params
    const stored = await findOrganisation(request.db, organisationId, {
      forChange: true
    })

    if (!stored) {
      throw notFoundError()
    }

    const revision = matchingRevision(request, stored.systemRevisionNumber)
    const requested = requestedMembers(
      changeContent(request.payload, {
        type: ORGANISATIONS,
        id: organisationId
      })
    )
    const changes = changesToOrganisation(stored, requested)

    if (!changesAnything(changes)) {
      return organisationResponse(h, stored)
    }

    await assertReferencesExist(request.db, changes.set)

    const result = await saveChange(request, {
      id: organisationId,
      revision,
      ...changes,
      ...changeBy(request)
    })
    const organisation = changedOrganisation(request, result)
    logRecordSaved(request, CHANGED, organisationId)

    return organisationResponse(h, organisation)
  }
}

export const organisationRoutes = [
  listRoute,
  readRoute,
  createRoute,
  changeRoute
]
