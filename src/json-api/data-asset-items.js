import { DISTRIBUTION_MEMBERS } from '#/domain/distributions.js'
import { isDataAssetIdentifier } from '#/domain/identifiers.js'
import { businessDateToText } from '#/repositories/business-dates.js'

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

function periodAttributes(period) {
  return {
    effectiveFromDate: businessDateToText(period.effectiveFromDate),
    ...(period.effectiveToDate && {
      effectiveToDate: businessDateToText(period.effectiveToDate)
    }),
    withdrawnFlag: period.withdrawnFlag === true
  }
}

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

export const DISTRIBUTION_LINK_TYPES = Object.freeze({
  distributionType: 'distributionTypes',
  accessMethod: 'accessMethods',
  distributionFormat: 'distributionFormats',
  authenticationMethod: 'authenticationMethods',
  licence: 'licences',
  dataService: 'dataServices'
})

function isDistributionLink({ name }) {
  return Object.hasOwn(DISTRIBUTION_LINK_TYPES, name)
}

export function distributionResource(distribution) {
  const members = DISTRIBUTION_MEMBERS.filter(
    ({ field }) => distribution[field] !== undefined
  )
  return {
    type: itemTypes.distributions,
    id: distribution.id,
    attributes: Object.fromEntries(
      members
        .filter((member) => !isDistributionLink(member))
        .map(({ name, field }) => [name, distribution[field]])
    ),
    relationships: Object.fromEntries(
      members
        .filter(isDistributionLink)
        .map(({ name, field }) => [
          name,
          linkTo(DISTRIBUTION_LINK_TYPES[name], distribution[field])
        ])
    )
  }
}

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
