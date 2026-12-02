import Joi from 'joi'

import { MAX_CODE_LENGTH, MAX_NAME_LENGTH } from '#/common/constants/limits.js'
import {
  LOWER_CASE_UUID_PATTERN,
  RESOURCE_TYPE_PATTERN
} from '#/common/constants/patterns.js'
import { collectionNames } from '#/database/collection-names.js'
import { changeContent } from '#/json-api/changed-resource.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'
import {
  newResourceContent,
  newResourceDocument
} from '#/json-api/new-resource.js'
import { linkedId, toOneRelationship } from '#/json-api/relationships.js'
import { requestFields } from '#/json-api/request-fields.js'
import { businessDateFromText } from '#/repositories/business-dates.js'
import { findOrganisations } from '#/repositories/organisations.js'
import { findPeople } from '#/repositories/people.js'
import {
  databaseCodeErrors,
  linkErrors
} from '#/routes/v1/data-asset-references.js'
import {
  ADDRESS_PARAMETERS,
  letThrough
} from '#/routes/v1/data-asset-requests.js'

// What a request to change a data asset's Data Owners, Data Stewards and
// Data Custodians may send (API, sections 4.1 and 6.2; rules, sections 5,
// 5.1, 5.3 and 6), the values it asks for, and the rules, section 5, step
// 7: its person, role and organisation exist.

const EFFECTIVE_FROM_DATE = 'effectiveFromDate'
const EFFECTIVE_TO_DATE = 'effectiveToDate'
const WITHDRAWN_FLAG = 'withdrawnFlag'
const READ_ONLY = 'READ_ONLY'

/** The resource types of these requests (OpenAPI document). */
export const governanceTypes = Object.freeze({
  assignments: 'dataAssetGovernanceAssignments',
  custodians: 'dataAssetCustodians',
  dataOwnerChanges: 'dataOwnerChanges'
})

const PEOPLE = 'people'
const PERSON = 'person'
const GOVERNANCE_ROLE = 'governanceRole'
const ORGANISATION = 'organisation'
const NEW_DATA_OWNER = 'newDataOwner'

// Any text is let through as a person's ID, so one that isn't a UUID gets
// the same 404 as one that names no registered person (rules, section 5.1)
const ANY_ID = Joi.string().allow('')

// A linkage of any type, as the OpenAPI document's `AnyResourceLinkage`
// allows, where the story has its own error for the wrong kind of record:
// a Data Owner or Data Steward that isn't a person, or a Data Custodian
// that isn't an organisation (S17)
const ANY_LINKAGE = Joi.object({
  data: Joi.object({
    type: Joi.string()
      .max(MAX_CODE_LENGTH)
      .pattern(RESOURCE_TYPE_PATTERN)
      .required(),
    id: Joi.string().max(MAX_NAME_LENGTH).required()
  }).required()
})

// A period's dates, when it's added: its start, and optionally its end
const NEW_PERIOD = Object.freeze({
  [EFFECTIVE_FROM_DATE]: requestFields.businessDate.required(),
  [EFFECTIVE_TO_DATE]: requestFields.businessDate
})

/** The Joi schema for a new governance assignment (S17). */
export const NEW_ASSIGNMENT = newResourceDocument(NEW_PERIOD, {
  [PERSON]: ANY_LINKAGE.required(),
  [GOVERNANCE_ROLE]: toOneRelationship(
    'dataAssetGovernanceRoles',
    requestFields.code
  ).required()
})

/** The Joi schema for a new Data Custodian (S17). */
export const NEW_CUSTODIAN = newResourceDocument(NEW_PERIOD, {
  [ORGANISATION]: ANY_LINKAGE.required()
})

/** The Joi schema for a change of Data Owner, in one step (D39). */
export const DATA_OWNER_CHANGE = newResourceDocument(
  {
    currentDataOwnerEffectiveToDate: requestFields.businessDate.required(),
    newDataOwnerEffectiveFromDate: requestFields.businessDate.required()
  },
  { [NEW_DATA_OWNER]: toOneRelationship(PEOPLE, ANY_ID).required() }
)

/**
 * The Joi schema for ending, re-dating or withdrawing an assignment or a
 * custodianship: a new `effectiveToDate`, or `withdrawnFlag: true`, or
 * both, and nothing else. Its start date and the members it links to, and
 * `null` or `false`, are let through so the route can refuse them with
 * 403 READ_ONLY (rules, section 6; BQ13).
 * @param {readonly string[]} fixedRelationships the relationships that
 *   never change, such as `person`
 * @returns {Joi.ObjectSchema}
 */
export function periodChangeDocument(fixedRelationships) {
  return Joi.object({
    data: Joi.object({
      type: Joi.string().required(),
      id: Joi.string().required(),
      attributes: Joi.object({
        [EFFECTIVE_TO_DATE]: requestFields.businessDate.allow(null),
        [WITHDRAWN_FLAG]: Joi.boolean().strict(),
        ...letThrough([EFFECTIVE_FROM_DATE])
      })
        .min(1)
        .required(),
      relationships: Joi.object(letThrough(fixedRelationships))
    }).required()
  }).required()
}

/** The relationships of an assignment and a custodianship that never change. */
export const FIXED_RELATIONSHIPS = Object.freeze({
  assignments: Object.freeze([PERSON, GOVERNANCE_ROLE]),
  custodians: Object.freeze([ORGANISATION])
})

/**
 * An assignment or custodianship is looked up only inside the data asset
 * in the address: anything that isn't a lower-case UUID gets 404.
 * @param {string} name the address's parameter, such as `assignmentId`
 * @returns {Joi.ObjectSchema}
 */
export function itemAddressParameters(name) {
  return ADDRESS_PARAMETERS.keys({
    [name]: Joi.string().pattern(LOWER_CASE_UUID_PATTERN).required()
  })
}

function refusal(code, pointer) {
  return errorObject(code, { source: { pointer } })
}

function attributePointer(name) {
  return `/data/attributes/${name}`
}

function relationshipPointer(name) {
  return `/data/relationships/${name}`
}

// A member that can't change, or a change the API never allows: the start
// date, an end date removed, a withdrawal undone, and the person, role or
// organisation (rules, sections 5.3 and 6)
function readOnlyRefusals({ attributes, relationships }) {
  const refusedAttributes = [
    Object.hasOwn(attributes, EFFECTIVE_FROM_DATE) && EFFECTIVE_FROM_DATE,
    attributes[EFFECTIVE_TO_DATE] === null && EFFECTIVE_TO_DATE,
    attributes[WITHDRAWN_FLAG] === false && WITHDRAWN_FLAG
  ].filter(Boolean)

  return [
    ...refusedAttributes.map((name) =>
      refusal(READ_ONLY, attributePointer(name))
    ),
    ...Object.keys(relationships).map((name) =>
      refusal(READ_ONLY, relationshipPointer(name))
    )
  ]
}

/**
 * What a change to an assignment or custodianship asks for, from a
 * document Joi has validated: a new end date, as a business date, and a
 * withdrawal. A `type` or `id` that isn't the address's gets 409
 * ID_MISMATCH; then a start date, a link, an end date removed (`null`) or
 * a withdrawal undone (`false`) each gets 403 READ_ONLY, all at once: an
 * end date can be changed but not removed, and a withdrawal is never
 * undone (S17, BQ13).
 * @param {{ data: object }} document
 * @param {{ type: string, id: string }} address the item's type and ID
 * @returns {{ effectiveToDate?: Date, withdrawnFlag?: true }}
 */
export function requestedPeriodChange(document, address) {
  const content = changeContent(document, address)
  const refusals = readOnlyRefusals(content)

  if (refusals.length > 0) {
    throw jsonApiError(refusals)
  }

  const { attributes } = content
  return {
    ...(attributes[EFFECTIVE_TO_DATE] && {
      effectiveToDate: businessDateFromText(attributes[EFFECTIVE_TO_DATE])
    }),
    ...(attributes[WITHDRAWN_FLAG] && { withdrawnFlag: true })
  }
}

function newPeriod(attributes) {
  return {
    effectiveFromDate: businessDateFromText(attributes[EFFECTIVE_FROM_DATE]),
    ...(attributes[EFFECTIVE_TO_DATE] && {
      effectiveToDate: businessDateFromText(attributes[EFFECTIVE_TO_DATE])
    })
  }
}

// The rules, section 6: the link is to the right kind of record (422)
function assertLinksTo(relationships, name, { type, code }) {
  if (relationships[name].data.type !== type) {
    throw jsonApiError([refusal(code, relationshipPointer(name))])
  }
}

/**
 * The person, role and dates of a new assignment, from a document Joi has
 * validated. A `type` that isn't the address's gets 409 ID_MISMATCH, an
 * `id` 403 READ_ONLY, and a `person` that isn't a person 422
 * ROLE_MUST_BE_PERSON: "a Data Owner must be a Person" (S17).
 * @param {{ data: object }} document
 * @returns {{ personId: string, governanceRoleCode: string, effectiveFromDate: Date, effectiveToDate?: Date }}
 */
export function newAssignmentFields(document) {
  const { attributes, relationships } = newResourceContent(
    document,
    governanceTypes.assignments
  )
  assertLinksTo(relationships, PERSON, {
    type: PEOPLE,
    code: 'ROLE_MUST_BE_PERSON'
  })

  return {
    personId: linkedId(relationships, PERSON),
    governanceRoleCode: linkedId(relationships, GOVERNANCE_ROLE),
    ...newPeriod(attributes)
  }
}

/**
 * The organisation and dates of a new Data Custodian, checked as
 * `newAssignmentFields` checks an assignment: an `organisation` that isn't
 * an organisation gets 422 CUSTODIAN_MUST_BE_ORGANISATION: "a Data
 * Custodian must be an Organisation" (S17).
 * @param {{ data: object }} document
 * @returns {{ organisationId: string, effectiveFromDate: Date, effectiveToDate?: Date }}
 */
export function newCustodianFields(document) {
  const { attributes, relationships } = newResourceContent(
    document,
    governanceTypes.custodians
  )
  assertLinksTo(relationships, ORGANISATION, {
    type: collectionNames.organisations,
    code: 'CUSTODIAN_MUST_BE_ORGANISATION'
  })

  return {
    organisationId: linkedId(relationships, ORGANISATION),
    ...newPeriod(attributes)
  }
}

/**
 * What a change of Data Owner asks for (D39): the current Data Owner's
 * end date, the new Data Owner and their start date. A `type` that isn't
 * `dataOwnerChanges` gets 409 ID_MISMATCH, and an `id` 403 READ_ONLY.
 * @param {{ data: object }} document
 * @returns {{ endDate: Date, personId: string, startDate: Date }}
 */
export function dataOwnerChangeFields(document) {
  const { attributes, relationships } = newResourceContent(
    document,
    governanceTypes.dataOwnerChanges
  )

  return {
    endDate: businessDateFromText(attributes.currentDataOwnerEffectiveToDate),
    personId: linkedId(relationships, NEW_DATA_OWNER),
    startDate: businessDateFromText(attributes.newDataOwnerEffectiveFromDate)
  }
}

function personLink(name) {
  return {
    field: 'personId',
    name,
    code: 'CHOOSE_REGISTERED_PERSON',
    find: findPeople
  }
}

const GOVERNANCE_ROLES = Object.freeze([
  [
    'governanceRoleCode',
    GOVERNANCE_ROLE,
    collectionNames.dataAssetGovernanceRoles,
    'Data Asset Governance Role'
  ]
])

function assertNoErrors(errors) {
  if (errors.length > 0) {
    throw jsonApiError(errors)
  }
}

/**
 * Checks a new assignment's person is registered and its role is in its
 * list (rules, section 5, step 7): 404 CHOOSE_REGISTERED_PERSON ("choose a
 * registered Person", S06, S17) and UNKNOWN_CODE, both at once, each
 * pointing at its relationship.
 * @param {import('mongodb').Db} db
 * @param {{ personId: string, governanceRoleCode: string }} fields
 * @param {Record<string, object>} relationships the request's
 *   relationships, to point at the member at fault
 */
export async function assertAssignmentReferencesExist(
  db,
  fields,
  relationships
) {
  const [person, role] = await Promise.all([
    linkErrors(db, fields, relationships, personLink(PERSON)),
    databaseCodeErrors(db, fields, relationships, GOVERNANCE_ROLES)
  ])
  assertNoErrors([...person, ...role])
}

/**
 * Checks the new Data Owner is a registered person (404
 * CHOOSE_REGISTERED_PERSON).
 * @param {import('mongodb').Db} db
 * @param {{ personId: string }} fields
 * @param {Record<string, object>} relationships
 */
export async function assertNewDataOwnerExists(db, fields, relationships) {
  assertNoErrors(
    await linkErrors(db, fields, relationships, personLink(NEW_DATA_OWNER))
  )
}

/**
 * Checks a new Data Custodian's organisation exists (404
 * UNKNOWN_ORGANISATION: "the Organisation does not exist", S17).
 * @param {import('mongodb').Db} db
 * @param {{ organisationId: string }} fields
 * @param {Record<string, object>} relationships
 */
export async function assertCustodianOrganisationExists(
  db,
  fields,
  relationships
) {
  assertNoErrors(
    await linkErrors(db, fields, relationships, {
      field: 'organisationId',
      name: ORGANISATION,
      code: 'UNKNOWN_ORGANISATION',
      find: findOrganisations
    })
  )
}

/**
 * 422 DATE_ORDER, with one error for each date at fault, pointing at it
 * (S17: "the effective to date cannot be before the effective from
 * date").
 * @param {{ member: string, message?: string }[]} problems each attribute
 *   at fault, and what's wrong, if not S17's words
 */
export function dateOrderError(problems) {
  return jsonApiError(
    problems.map(({ member, message }) =>
      errorObject('DATE_ORDER', {
        detail:
          message ??
          'The effective to date cannot be before the effective from date',
        source: { pointer: attributePointer(member) }
      })
    )
  )
}
