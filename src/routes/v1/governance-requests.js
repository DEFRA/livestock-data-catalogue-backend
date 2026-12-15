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
  letThrough,
  refusal
} from '#/routes/v1/data-asset-requests.js'

const EFFECTIVE_FROM_DATE = 'effectiveFromDate'
const EFFECTIVE_TO_DATE = 'effectiveToDate'
const WITHDRAWN_FLAG = 'withdrawnFlag'
const READ_ONLY = 'READ_ONLY'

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

const ANY_ID = Joi.string().max(MAX_NAME_LENGTH).allow('')

const ANY_LINKAGE = Joi.object({
  data: Joi.object({
    type: Joi.string()
      .max(MAX_CODE_LENGTH)
      .pattern(RESOURCE_TYPE_PATTERN)
      .required(),
    id: Joi.string().max(MAX_NAME_LENGTH).required()
  }).required()
})

const NEW_PERIOD = Object.freeze({
  [EFFECTIVE_FROM_DATE]: requestFields.businessDate.required(),
  [EFFECTIVE_TO_DATE]: requestFields.businessDate
})

export const NEW_ASSIGNMENT = newResourceDocument(NEW_PERIOD, {
  [PERSON]: ANY_LINKAGE.required(),
  [GOVERNANCE_ROLE]: toOneRelationship(
    collectionNames.dataAssetGovernanceRoles,
    requestFields.code
  ).required()
})

export const NEW_CUSTODIAN = newResourceDocument(NEW_PERIOD, {
  [ORGANISATION]: ANY_LINKAGE.required()
})

export const DATA_OWNER_CHANGE = newResourceDocument(
  {
    currentDataOwnerEffectiveToDate: requestFields.businessDate.required(),
    newDataOwnerEffectiveFromDate: requestFields.businessDate.required()
  },
  { [NEW_DATA_OWNER]: toOneRelationship(PEOPLE, ANY_ID).required() }
)

export function periodChangeDocument(fixedRelationships) {
  return Joi.object({
    data: Joi.object({
      type: Joi.string().max(MAX_CODE_LENGTH).required(),
      id: Joi.string().max(MAX_NAME_LENGTH).required(),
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

export const FIXED_RELATIONSHIPS = Object.freeze({
  assignments: Object.freeze([PERSON, GOVERNANCE_ROLE]),
  custodians: Object.freeze([ORGANISATION])
})

export function itemAddressParameters(name) {
  return ADDRESS_PARAMETERS.keys({
    [name]: Joi.string().pattern(LOWER_CASE_UUID_PATTERN).required()
  })
}

function attributePointer(name) {
  return `/data/attributes/${name}`
}

function relationshipPointer(name) {
  return `/data/relationships/${name}`
}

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

function assertLinksTo(relationships, name, { type, code }) {
  if (relationships[name].data.type !== type) {
    throw jsonApiError([refusal(code, relationshipPointer(name))])
  }
}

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

export async function assertNewDataOwnerExists(db, fields, relationships) {
  assertNoErrors(
    await linkErrors(db, fields, relationships, personLink(NEW_DATA_OWNER))
  )
}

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
