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

// Who can see and manage what (rules, sections 1, 2 and 9). Pure functions
// of the user, the data asset and today's date, so every route applies the
// same rules (BD15), and they're tested without a database.
//
// The user is who the rules know about: their catalogue roles, from the
// access token, and the internal ID of their registered person, or `null`
// if they aren't one. The data asset is as the repository gives it, with
// internal IDs as text and business dates as Dates.

/**
 * @typedef {{ roles: readonly string[], personId: string | null }} CatalogueUser
 */

/**
 * The publication states catalogue users can see (S11). Any other,
 * including one an administrator added, is hidden (fail closed).
 */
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

/**
 * Whether everyone with a catalogue role can see a data asset in this
 * publication state: only published and deprecated ones (S11).
 * @param {string} publicationStateCode
 * @returns {boolean}
 */
export function isVisibleToEveryone(publicationStateCode) {
  return VISIBLE_PUBLICATION_STATES.includes(publicationStateCode)
}

/**
 * Whether the user can create data assets: only with the `DataSteward`
 * role, also when they're a catalogue administrator (S05, A10). They must
 * also be a registered person (BQ11), which the route checks separately so
 * it can say which is missing.
 * @param {CatalogueUser} user
 * @returns {boolean}
 */
export function mayCreateDataAssets(user) {
  return holdsDataStewardRole(user)
}

/**
 * Whether a registered person is a current Data Steward of the data asset
 * today: a DATA_STEWARD assignment that's current, and not withdrawn.
 * @param {{ governanceAssignments?: object[] }} dataAsset
 * @param {string | null} personId
 * @param {Date} today
 * @returns {boolean}
 */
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

/**
 * Whether the user manages the data asset, in any state: a catalogue
 * administrator, or a current Data Steward of it who also holds the
 * `DataSteward` role (rules, section 1; BQ10). Being its Data Owner, or
 * holding only the `DataOwner` role, isn't enough (Q40, BQ9).
 * @param {CatalogueUser} user
 * @param {object} dataAsset
 * @param {Date} today
 * @returns {boolean}
 */
export function canManage(user, dataAsset, today) {
  return (
    isAdministrator(user) ||
    (holdsDataStewardRole(user) &&
      isCurrentDataSteward(dataAsset, user.personId, today))
  )
}

/**
 * Whether the user can see the data asset: everyone sees a published or
 * deprecated one, and its managers see it in any state. Anyone else gets
 * 404, the same as an unknown identifier (rules, section 9).
 * @param {CatalogueUser} user
 * @param {object} dataAsset
 * @param {Date} today
 * @returns {boolean}
 */
export function canSee(user, dataAsset, today) {
  return (
    isVisibleToEveryone(dataAsset.publicationStateCode) ||
    canManage(user, dataAsset, today)
  )
}

/**
 * Why the user may not add, end or withdraw a data asset's Data Owners,
 * Data Stewards and Data Custodians, or change its Data Owner, if they
 * may not: only a catalogue administrator may (S17, Q24, BQ13). A data
 * steward, even a current Data Steward of it, is told to ask one
 * (ASK_CATALOGUE_ADMINISTRATOR); anyone else is refused (FORBIDDEN).
 * @param {CatalogueUser} user
 * @returns {'ASK_CATALOGUE_ADMINISTRATOR' | 'FORBIDDEN' | null} `null`
 *   when they may
 */
export function roleAssignmentRefusal(user) {
  if (isAdministrator(user)) {
    return null
  }
  return holdsDataStewardRole(user)
    ? 'ASK_CATALOGUE_ADMINISTRATOR'
    : 'FORBIDDEN'
}

/**
 * Whether the user may list the data assets they manage ("Your data
 * assets", journey 3): a data steward or a catalogue administrator. Anyone
 * else gets 403.
 * @param {CatalogueUser} user
 * @returns {boolean}
 */
export function mayListManagedDataAssets(user) {
  return isAdministrator(user) || holdsDataStewardRole(user)
}

/**
 * Which data assets the user manages, in any state, for "Your data assets"
 * (rules, section 1; service plan, criterion 13), as `canManage` decides:
 * a catalogue administrator manages every one, and a data steward the ones
 * they're a current Data Steward of on the day. Anyone else manages none,
 * including a data steward who isn't a registered person.
 * @param {CatalogueUser} user
 * @returns {{ every: true } | { dataStewardPersonId: string } | { none: true }}
 */
export function managedDataAssetsOf(user) {
  if (isAdministrator(user)) {
    return { every: true }
  }

  if (holdsDataStewardRole(user) && user.personId !== null) {
    return { dataStewardPersonId: user.personId }
  }

  return { none: true }
}

/**
 * What the user may do with the data asset now, for its `meta.permissions`
 * (A5), as the OpenAPI document defines each flag. The API checks every
 * change again, whatever these say.
 * @param {CatalogueUser} user
 * @param {{ publicationStateCode: string, acceptanceDate?: Date }} dataAsset
 * @param {Date} today
 * @returns {{ canManage: boolean, canAssignRoles: boolean, canPublish: boolean, canDeprecate: boolean, canRetire: boolean, canDelete: boolean }}
 */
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

/**
 * The role the user acted in, for the change history and audit events
 * (A9): a user with both roles acts as a catalogue administrator, except
 * when creating a data asset, which only a data steward can do.
 * @param {CatalogueUser} user
 * @param {{ creating?: boolean }} [action]
 * @returns {string} CATALOGUE_ADMINISTRATOR or DATA_STEWARD
 */
export function roleActedIn(user, { creating = false } = {}) {
  return isAdministrator(user) && !creating
    ? madeByRoles.catalogueAdministrator
    : madeByRoles.dataSteward
}

// The roles whose current holders everyone sees (A4)
const ROLES_SHOWN_TO_EVERYONE = Object.freeze([
  governanceRoles.dataOwner,
  governanceRoles.dataSteward
])

/**
 * The governance assignments the user is shown (A4): its managers get every
 * one, including previous, future and withdrawn ones. Anyone else gets only
 * the current Data Owner and Data Stewards: never an assignment in a role
 * an administrator added (BQ12), which has no behaviour yet (fail closed).
 * @template {{ governanceRoleCode: string }} T
 * @param {{ governanceAssignments?: T[] }} dataAsset
 * @param {{ manages: boolean, today: Date }} viewer
 * @returns {T[]}
 */
export function shownAssignments(dataAsset, { manages, today }) {
  const assignments = dataAsset.governanceAssignments ?? []

  return manages
    ? assignments
    : currentOn(assignments, today).filter(({ governanceRoleCode }) =>
        ROLES_SHOWN_TO_EVERYONE.includes(governanceRoleCode)
      )
}

/**
 * The Data Custodians the user is shown, as for assignments (A4).
 * @template T
 * @param {{ custodians?: T[] }} dataAsset
 * @param {{ manages: boolean, today: Date }} viewer
 * @returns {T[]}
 */
export function shownCustodians(dataAsset, { manages, today }) {
  const custodians = dataAsset.custodians ?? []
  return manages ? custodians : currentOn(custodians, today)
}

/**
 * The data asset's relationships the user is shown (rules, section 9; A3):
 * its managers get every one, so they can remove one whose target they
 * can't see. Anyone else doesn't get relationships to data assets they
 * can't see, so those identifiers never leak. Addresses outside the
 * catalogue are shown to everyone.
 * @template {{ targetResourceIdentifier: string }} T
 * @param {{ relationships?: T[] }} dataAsset
 * @param {{ manages: boolean, visibleIdentifiers: ReadonlySet<string> }} viewer
 *   the identifiers of the related data assets the user can see
 * @returns {T[]}
 */
export function shownRelationships(dataAsset, { manages, visibleIdentifiers }) {
  const relationships = dataAsset.relationships ?? []

  return manages
    ? relationships
    : relationships.filter(
        ({ targetResourceIdentifier: target }) =>
          !isDataAssetIdentifier(target) || visibleIdentifiers.has(target)
      )
}
