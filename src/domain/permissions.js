import { roles } from '#/common/constants/roles.js'
import { isDataAssetIdentifier } from '#/domain/identifiers.js'
import { currentOn } from '#/domain/periods.js'
import {
  isAllowedStateChange,
  publicationActions
} from '#/domain/publication-states.js'
import {
  governanceRoles,
  madeByRoles,
  publicationStates
} from '#/reference-data/internal-codes.js'

export const VISIBLE_PUBLICATION_STATES = Object.freeze([
  publicationStates.published,
  publicationStates.deprecated
])

function isAdministrator(user) {
  return user.roles.includes(roles.administrator)
}

function holdsDataStewardRole(user) {
  return user.roles.includes(roles.dataSteward)
}

export function isVisibleToEveryone(publicationStateCode) {
  return VISIBLE_PUBLICATION_STATES.includes(publicationStateCode)
}

export function mayCreateDataAssets(user) {
  return holdsDataStewardRole(user)
}

export function isCurrentDataSteward(dataAsset, personId, today) {
  return (
    personId !== null &&
    currentOn(dataAsset.governanceAssignments ?? [], today).some(
      (assignment) =>
        assignment.personId === personId &&
        assignment.governanceRoleCode === governanceRoles.dataSteward
    )
  )
}

export function canManage(user, dataAsset, today) {
  return (
    isAdministrator(user) ||
    (holdsDataStewardRole(user) &&
      isCurrentDataSteward(dataAsset, user.personId, today))
  )
}

export function canSee(user, dataAsset, today) {
  return (
    isVisibleToEveryone(dataAsset.publicationStateCode) ||
    canManage(user, dataAsset, today)
  )
}

export function roleAssignmentRefusal(user) {
  if (isAdministrator(user)) {
    return null
  }
  return holdsDataStewardRole(user)
    ? 'ASK_CATALOGUE_ADMINISTRATOR'
    : 'FORBIDDEN'
}

export function mayListManagedDataAssets(user) {
  return isAdministrator(user) || holdsDataStewardRole(user)
}

export function managedDataAssetsOf(user) {
  if (isAdministrator(user)) {
    return { every: true }
  }

  if (holdsDataStewardRole(user) && user.personId !== null) {
    return { dataStewardPersonId: user.personId }
  }

  return { none: true }
}

export function permissionsFor(user, dataAsset, today) {
  const manages = canManage(user, dataAsset, today)
  const state = dataAsset.publicationStateCode
  const isDraft = state === publicationStates.draft

  return {
    canManage: manages,
    canAssignRoles:
      isAdministrator(user) && state !== publicationStates.retired,
    canPublish:
      manages && isAllowedStateChange(publicationActions.publish, state),
    canDeprecate:
      manages && isAllowedStateChange(publicationActions.deprecate, state),
    canRetire:
      manages && isAllowedStateChange(publicationActions.retire, state),
    canDelete: manages && isDraft && dataAsset.acceptanceDate === undefined
  }
}

export function roleActedIn(user, { creating = false } = {}) {
  return isAdministrator(user) && !creating
    ? madeByRoles.catalogueAdministrator
    : madeByRoles.dataSteward
}

const ROLES_SHOWN_TO_EVERYONE = Object.freeze([
  governanceRoles.dataOwner,
  governanceRoles.dataSteward
])

export function shownAssignments(dataAsset, { manages, today }) {
  const assignments = dataAsset.governanceAssignments ?? []

  return manages
    ? assignments
    : currentOn(assignments, today).filter(({ governanceRoleCode }) =>
        ROLES_SHOWN_TO_EVERYONE.includes(governanceRoleCode)
      )
}

export function shownCustodians(dataAsset, { manages, today }) {
  const custodians = dataAsset.custodians ?? []
  return manages ? custodians : currentOn(custodians, today)
}

export function shownRelationships(dataAsset, { manages, visibleIdentifiers }) {
  const relationships = dataAsset.relationships ?? []

  return manages
    ? relationships
    : relationships.filter(
        ({ targetResourceIdentifier: target }) =>
          !isDataAssetIdentifier(target) || visibleIdentifiers.has(target)
      )
}
