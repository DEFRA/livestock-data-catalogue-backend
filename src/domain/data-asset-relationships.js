import { MAX_DATA_ASSET_LIST_ITEMS } from '#/common/constants/limits.js'
import { isDataAssetIdentifier } from '#/domain/identifiers.js'
import { isMaterialMember } from '#/domain/material-changes.js'
import { isAddressWithScheme } from '#/domain/publication-checks.js'
import { publicationStates } from '#/reference-data/internal-codes.js'

// The rules for a data asset's relationships (S16, Q9, Q20; rules, sections
// 4 and 5.1; data model, section 3.1.4). Pure functions, tested without a
// database.

// The data asset's member that holds its relationships
const RELATIONSHIPS = 'dataAssetRelationships'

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

/**
 * What adding or removing a relationship does to the data asset's
 * publication state, from the one definition of a material change (rules,
 * section 4): relationships aren't material, so a published data asset
 * stays published, with no history entry. No publication check looks at
 * relationships, so a deprecated data asset always stays complete.
 * @param {{ publicationStateCode: string }} dataAsset
 * @param {{ material?: boolean }} [definition] whether relationships are
 *   material, from `isMaterialMember` unless given
 * @returns {{ material: boolean, returnedToDraft: boolean }}
 */
export function relationshipChangeEffect(
  dataAsset,
  { material = isMaterialMember(RELATIONSHIPS) } = {}
) {
  return {
    material,
    returnedToDraft:
      material && dataAsset.publicationStateCode === publicationStates.published
  }
}

/**
 * What a change history entry records of a relationship added or removed:
 * its ID, target and type (data model, section 3.11).
 * @param {string} changeKindCode one of `itemChangeKinds`
 * @param {{ id: string, targetResourceIdentifier: string, relationshipTypeCode: string }} relationship
 * @returns {{ attributeChanges: object[], itemChanges: object[] }}
 */
export function relationshipHistoryChanges(changeKindCode, relationship) {
  const { id, targetResourceIdentifier, relationshipTypeCode } = relationship

  return {
    attributeChanges: [],
    itemChanges: [
      {
        memberName: RELATIONSHIPS,
        changeKindCode,
        itemId: id,
        targetResourceIdentifier,
        relationshipTypeCode
      }
    ]
  }
}
