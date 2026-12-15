import { MAX_DATA_ASSET_LIST_ITEMS } from '#/common/constants/limits.js'
import { isDataAssetIdentifier } from '#/domain/identifiers.js'
import { isMaterialMember } from '#/domain/material-changes.js'
import { isAddressWithScheme } from '#/domain/publication-checks.js'
import { publicationStates } from '#/reference-data/internal-codes.js'

export const RELATIONSHIPS = 'dataAssetRelationships'

const EXTERNAL_TARGET_SCHEMES = Object.freeze(['https'])

export const relationshipTargetKinds = Object.freeze({
  dataAsset: 'DATA_ASSET',
  itself: 'ITSELF',
  external: 'EXTERNAL',
  invalid: 'INVALID'
})

export const relationshipProblems = Object.freeze({
  alreadyRecorded: 'RELATIONSHIP_ALREADY_RECORDED',
  listFull: 'LIST_FULL'
})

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

export function relationshipChangeEffect(dataAsset) {
  const material = isMaterialMember(RELATIONSHIPS)

  return {
    material,
    returnedToDraft:
      material && dataAsset.publicationStateCode === publicationStates.published
  }
}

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
