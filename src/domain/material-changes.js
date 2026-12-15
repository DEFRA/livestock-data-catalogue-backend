import { itemChangeKinds } from '#/reference-data/internal-codes.js'

const MATERIAL_MEMBERS = Object.freeze([
  'titleName',
  'description',
  'publicationState',
  'lifecycleState',
  'dataAssetType',
  'domain',
  'updateFrequency',
  'accessRightsDescription',
  'provenanceDescription',
  'creator',
  'creationDate',
  'acceptanceDate',
  'modificationDate',
  'validFromDate',
  'informationAsset',
  'categories',
  'keywords',
  'jurisdictions',
  'governanceAssignments',
  'custodians',
  'distributions'
])

const GOVERNANCE_ASSIGNMENTS = 'governanceAssignments'

export function isMaterialMember(memberName) {
  return MATERIAL_MEMBERS.includes(memberName)
}

export function isMaterialChange({ attributeChanges, itemChanges }) {
  return (
    attributeChanges.some(({ attributeName }) =>
      isMaterialMember(attributeName)
    ) || itemChanges.some(({ memberName }) => isMaterialMember(memberName))
  )
}

export function changedMemberNames({ attributeChanges, itemChanges }) {
  return [
    ...new Set([
      ...attributeChanges.map(({ attributeName }) => attributeName),
      ...itemChanges.map(({ memberName }) => memberName)
    ])
  ]
}

export function attributeChange(attributeName, previousValue, newValue) {
  return {
    attributeName,
    previousValue: previousValue ?? null,
    newValue: newValue ?? null
  }
}

export function assignmentItemChange(changeKindCode, assignment) {
  const { id, personId, governanceRoleCode, effectiveFromDate } = assignment

  return {
    memberName: GOVERNANCE_ASSIGNMENTS,
    changeKindCode,
    itemId: id,
    personId,
    governanceRoleCode,
    effectiveFromDate,
    ...(assignment.effectiveToDate && {
      effectiveToDate: assignment.effectiveToDate
    })
  }
}

export function creationChanges({
  titleName,
  description,
  organisationId,
  governanceAssignments
}) {
  return {
    attributeChanges: [
      attributeChange('titleName', null, titleName),
      attributeChange('description', null, description),
      attributeChange('organisation', null, organisationId)
    ],
    itemChanges: governanceAssignments.map((assignment) =>
      assignmentItemChange(itemChangeKinds.added, assignment)
    )
  }
}

export function historyEntry({ changeTypeCode, madeBy, now, changes }) {
  return {
    changeTypeCode,
    madeByRoleCode: madeBy.roleCode,
    attributeChanges: changes.attributeChanges,
    itemChanges: changes.itemChanges,
    systemCreatedDateTime: now,
    systemCreatedByUserId: madeBy.userId
  }
}
