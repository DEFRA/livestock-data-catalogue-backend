import { MAX_DATA_ASSET_LIST_ITEMS } from '#/common/constants/limits.js'
import { isDataAssetIdentifier } from '#/domain/identifiers.js'
import { isAddressWithScheme } from '#/domain/publication-checks.js'

// The rules for a data asset's relationships (S16, Q9, Q20; rules, sections
// 4 and 5.1; data model, section 3.1.4). Pure functions, tested without a
// database.

// Relationships aren't material (rules, section 4), so adding or removing
// one never sends a published data asset back to Draft, and a deprecated
// data asset stays complete, because no publication check looks at them
export const RELATIONSHIP_CHANGE_RETURNS_TO_DRAFT = false

// A target outside the catalogue is an `https` address (provisional, Q9,
// BQ20)
const EXTERNAL_TARGET_SCHEMES = Object.freeze(['https'])

/** What a relationship's target can be. */
export const relationshipTargetKinds = Object.freeze({
  dataAsset: 'DATA_ASSET',
  itself: 'ITSELF',
  external: 'EXTERNAL',
  invalid: 'INVALID'
})

/** What can stop a relationship being added, besides its target. */
export const relationshipProblems = Object.freeze({
  alreadyRecorded: 'RELATIONSHIP_ALREADY_RECORDED',
  listFull: 'LIST_FULL'
})

/**
 * What a relationship's target is: another data asset, by its identifier;
 * the data asset itself; an `https` address outside the catalogue, with the
 * same rules on its host and characters as any other address the catalogue
 * stores (BQ20, BQ24); or neither.
 * @param {string} target the target resource identifier, as sent
 * @param {string} identifier the data asset's own identifier
 * @returns {string} one of `relationshipTargetKinds`
 */
export function relationshipTargetKind(target, identifier) {
  if (isDataAssetIdentifier(target)) {
    return target === identifier
      ? relationshipTargetKinds.itself
      : relationshipTargetKinds.dataAsset
  }

  return isAddressWithScheme(target, EXTERNAL_TARGET_SCHEMES)
    ? relationshipTargetKinds.external
    : relationshipTargetKinds.invalid
}

/**
 * What stops a new relationship being added to the data asset, if
 * anything, in the order of the rules, section 5: the same target and
 * type already recorded (S16: "no duplicate Data Asset Relationship is
 * created"), then a full list (A8).
 * @param {{ relationships?: { targetResourceIdentifier: string, relationshipTypeCode: string }[] }} dataAsset
 * @param {{ targetResourceIdentifier: string, relationshipTypeCode: string }} relationship
 * @returns {string | null} one of `relationshipProblems`, or `null`
 */
export function relationshipProblem(dataAsset, relationship) {
  const relationships = dataAsset.relationships ?? []

  if (
    relationships.some(
      ({ targetResourceIdentifier, relationshipTypeCode }) =>
        targetResourceIdentifier === relationship.targetResourceIdentifier &&
        relationshipTypeCode === relationship.relationshipTypeCode
    )
  ) {
    return relationshipProblems.alreadyRecorded
  }

  return relationships.length >= MAX_DATA_ASSET_LIST_ITEMS.relationships
    ? relationshipProblems.listFull
    : null
}
