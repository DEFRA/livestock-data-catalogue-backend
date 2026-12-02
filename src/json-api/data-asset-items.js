import { isDataAssetIdentifier } from '#/domain/identifiers.js'
import { businessDateToText } from '#/repositories/business-dates.js'

// A data asset's embedded items as JSON:API resources (API, section 4.1):
// governance assignments, custodians, distributions and relationships. None
// has a GET address of its own, so none has `links.self` (A7). Business
// dates are shown as YYYY-MM-DD.

/** The resource types of a data asset's embedded items. */
export const itemTypes = Object.freeze({
  governanceAssignments: 'dataAssetGovernanceAssignments',
  custodians: 'dataAssetCustodians',
  distributions: 'distributions',
  relationships: 'dataAssetRelationships'
})

const DATA_ASSETS = 'dataAssets'

function linkTo(type, id) {
  return { data: { type, id } }
}

// A period's dates, and whether it was withdrawn (BQ13)
function periodAttributes(period) {
  return {
    effectiveFromDate: businessDateToText(period.effectiveFromDate),
    ...(period.effectiveToDate && {
      effectiveToDate: businessDateToText(period.effectiveToDate)
    }),
    withdrawnFlag: period.withdrawnFlag === true
  }
}

/**
 * A governance assignment as a JSON:API resource.
 * @param {{ id: string, personId: string, governanceRoleCode: string, effectiveFromDate: Date, effectiveToDate?: Date, withdrawnFlag?: boolean }} assignment
 * @returns {object}
 */
export function assignmentResource(assignment) {
  return {
    type: itemTypes.governanceAssignments,
    id: assignment.id,
    attributes: periodAttributes(assignment),
    relationships: {
      person: linkTo('people', assignment.personId),
      governanceRole: linkTo(
        'dataAssetGovernanceRoles',
        assignment.governanceRoleCode
      )
    }
  }
}

/**
 * A Data Custodian as a JSON:API resource.
 * @param {{ id: string, organisationId: string, effectiveFromDate: Date, effectiveToDate?: Date, withdrawnFlag?: boolean }} custodian
 * @returns {object}
 */
export function custodianResource(custodian) {
  return {
    type: itemTypes.custodians,
    id: custodian.id,
    attributes: periodAttributes(custodian),
    relationships: {
      organisation: linkTo('organisations', custodian.organisationId)
    }
  }
}

const DISTRIBUTION_ATTRIBUTES = Object.freeze([
  'name',
  'description',
  'accessReference',
  'downloadReference',
  'brokerReference',
  'topicName',
  'byteSizeQuantity',
  'versionNumber'
])

// Each relationship of a distribution: its name, the field that holds the
// linked code or ID, and the linked resource's type
const DISTRIBUTION_LINKS = Object.freeze([
  ['distributionType', 'distributionTypeCode', 'distributionTypes'],
  ['accessMethod', 'accessMethodCode', 'accessMethods'],
  ['distributionFormat', 'distributionFormatCode', 'distributionFormats'],
  ['authenticationMethod', 'authenticationMethodCode', 'authenticationMethods'],
  ['licence', 'licenceCode', 'licences'],
  ['dataService', 'dataServiceId', 'dataServices']
])

/**
 * A distribution as a JSON:API resource. A link it doesn't have is left
 * out.
 * @param {{ id: string } & Record<string, unknown>} distribution
 * @returns {object}
 */
export function distributionResource(distribution) {
  return {
    type: itemTypes.distributions,
    id: distribution.id,
    attributes: Object.fromEntries(
      DISTRIBUTION_ATTRIBUTES.filter(
        (name) => distribution[name] !== undefined
      ).map((name) => [name, distribution[name]])
    ),
    relationships: Object.fromEntries(
      DISTRIBUTION_LINKS.filter(
        ([, field]) => distribution[field] !== undefined
      ).map(([name, field, type]) => [name, linkTo(type, distribution[field])])
    )
  }
}

/**
 * A data asset relationship as a JSON:API resource. When its target is a
 * data asset, `target` links to it by identifier, even when the user can't
 * see it: someone who manages the data asset still needs to remove it (A3).
 * An address outside the catalogue has a `null` target.
 * @param {{ id: string, targetResourceIdentifier: string, relationshipTypeCode: string, description?: string }} relationship
 * @returns {object}
 */
export function relationshipResource(relationship) {
  const target = relationship.targetResourceIdentifier

  return {
    type: itemTypes.relationships,
    id: relationship.id,
    attributes: {
      targetResourceIdentifier: target,
      ...(relationship.description && {
        description: relationship.description
      })
    },
    relationships: {
      relationshipType: linkTo(
        'relationshipTypes',
        relationship.relationshipTypeCode
      ),
      target: {
        data: isDataAssetIdentifier(target)
          ? { type: DATA_ASSETS, id: target }
          : null
      }
    }
  }
}
