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
// Where another resource, such as a delivery group, names its organisation
const LINKED_ORGANISATION_POINTER = '/data/relationships/organisation'

// The relationships' names in the API, and the fields they're saved in
const PARENT = 'parentOrganisation'
const TYPE = 'organisationType'

// A change of parent takes this lock for its check and its write, so 2
// changes at once can't each pass the check and together make a cycle
// (A6; data model, section 6). Each holds it for milliseconds, so waiting
// up to 5 seconds is plenty. A lock left by an instance that stopped
// expires within 2 minutes; until then, a change of parent fails.
const HIERARCHY_LOCK = 'organisation-hierarchy'
const HIERARCHY_LOCK_WAIT = Object.freeze({
  attempts: 50,
  intervalMilliseconds: 100,
  failureMessage:
    'Could not take the organisation hierarchy lock: another change of parent kept it too long'
})
const HIERARCHY_LOCK_NOT_FREED =
  'Could not free the organisation hierarchy lock: it expires within 2 minutes'

// What the rules can decide about a change, besides the repository's
// revisionOutcomes
const ruleOutcomes = Object.freeze({
  nameInUse: 'NAME_IN_USE',
  circularHierarchy: 'CIRCULAR_HIERARCHY'
})

// What an organisation's resource shows as attributes: listed, so a field
// added to the record later is never shown by accident
const ATTRIBUTE_NAMES = Object.freeze([
  'name',
  'abbreviatedName',
  'description',
  'websiteReference'
])

// The organisation's internal ID in the address. Anything that isn't a
// lower-case UUID gets 404, the same as an unknown one
const ADDRESS_PARAMETERS = Joi.object({
  organisationId: Joi.string().pattern(LOWER_CASE_UUID_PATTERN).required()
})

// Any text is let through as the parent's ID, so one that isn't a UUID
// gets 404 UNKNOWN_PARENT_ORGANISATION, the same as one that names no
// organisation (rules, section 5.1). `null` means no parent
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

// `null` removes an optional member. The name and the type can only be
// replaced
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

/**
 * An organisation as a JSON:API resource. It always has both relationships,
 * with `null` data when it has no parent. Other resources include it, such
 * as a person's organisation, so every response shows it the same way.
 * @param {object} organisation as the organisations repository gives it
 * @returns {object}
 */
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

// The members a request sends, named as they're saved. A relationship
// sent as `null` is a removal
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

// An ID that isn't a lower-case UUID names no organisation
async function isKnownOrganisation(db, id) {
  return LOWER_CASE_UUID_PATTERN.test(id) && organisationExists(db, id)
}

/**
 * The rules, section 5, step 7, for a resource that links to an
 * organisation, such as a delivery group: the organisation exists, else 404
 * UNKNOWN_ORGANISATION ("the Organisation does not exist"). A linkage `id`
 * that isn't a lower-case UUID names none.
 * @param {import('mongodb').Db} db
 * @param {string} organisationId the linkage's `id`, as sent
 */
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

// The rules, section 5, step 7: the type is in its list, and the parent
// exists. Both are reported when both are wrong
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

// One line, and one audit event, for each organisation created or
// changed, with only its ID (`logRecordSaved`)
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

// The rules, section 5, steps 8 and 10, then the write, all seeing the
// same database: the name isn't another organisation's, and a new parent
// doesn't make the organisation its own ancestor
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

// Saves a change in one transaction where MongoDB runs them, under the
// hierarchy lock when it gives the organisation a new parent. A name
// another save took after the check is refused by the unique index, which
// aborts the transaction, so it's turned into its outcome once it's over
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

    // Hapi has already checked the body's shape (400). Then, in the order
    // of the rules, section 5: the record, its revision, and whether the
    // body's type and id are the address's
    const revision = matchingRevision(request, stored.systemRevisionNumber)
    const requested = requestedMembers(
      changeContent(request.payload, {
        type: ORGANISATIONS,
        id: organisationId
      })
    )
    const changes = changesToOrganisation(stored, requested)

    // Saving the values it already has changes nothing (D40)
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

/**
 * The organisations API (API, sections 6.3 and 6.5; S01, S02). Everyone
 * with a catalogue role can list and read organisations. A catalogue
 * administrator can create them, and rename them or change their details,
 * type or parent, with the organisation's `If-Match`. Names are unique
 * ignoring case, and an organisation can't be its own ancestor. Records
 * link to an organisation by its internal ID, so a rename keeps every
 * link. Organisations are never deleted in Phase 1 (BQ5).
 */
export const organisationRoutes = [
  listRoute,
  readRoute,
  createRoute,
  changeRoute
]
