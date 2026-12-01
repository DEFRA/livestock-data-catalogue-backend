// What a material change is, and the change history entries that record
// changes (Q28, Q41, Q43; rules, section 4; data model, section 3.11). The
// same definition decides both the change history and the return to Draft,
// so they can never disagree. Values pass through as they're stored (a
// code, an internal ID, a date or text), and are never cut short: the
// history page turns codes and IDs into names when it shows them (A9).

import { itemChangeKinds } from '#/reference-data/internal-codes.js'

// Q28: "a mandatory or publication-checked field, a governance or
// custodian assignment, the publication or lifecycle state, or a
// distribution", by API member name. Everything else (the Valid To Date,
// coverage, spatial coverage, version, the review details, the delivery
// group and relationships) isn't material. The Metadata Date is set on
// every change and never compared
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

/**
 * Whether a change to this member is material.
 * @param {string} memberName the API member name, such as `domain`
 * @returns {boolean}
 */
export function isMaterialMember(memberName) {
  return MATERIAL_MEMBERS.includes(memberName)
}

/**
 * Whether a change is material: it changes a material member, or adds,
 * removes, changes or withdraws an item in a material list.
 * @param {{ attributeChanges: { attributeName: string }[], itemChanges: { memberName: string }[] }} changes
 * @returns {boolean}
 */
export function isMaterialChange({ attributeChanges, itemChanges }) {
  return (
    attributeChanges.some(({ attributeName }) =>
      isMaterialMember(attributeName)
    ) || itemChanges.some(({ memberName }) => isMaterialMember(memberName))
  )
}

/**
 * The names of the members a change changed, each once, in order: what an
 * audit event records of a change (API, section 9).
 * @param {{ attributeChanges: { attributeName: string }[], itemChanges: { memberName: string }[] }} changes
 * @returns {string[]}
 */
export function changedMemberNames({ attributeChanges, itemChanges }) {
  return [
    ...new Set([
      ...attributeChanges.map(({ attributeName }) => attributeName),
      ...itemChanges.map(({ memberName }) => memberName)
    ])
  ]
}

/**
 * One changed member, with its full old and new values: `null` for none.
 * @param {string} attributeName the API member name
 * @param {unknown} previousValue
 * @param {unknown} newValue
 * @returns {{ attributeName: string, previousValue: unknown, newValue: unknown }}
 */
export function attributeChange(attributeName, previousValue, newValue) {
  return {
    attributeName,
    previousValue: previousValue ?? null,
    newValue: newValue ?? null
  }
}

/**
 * A governance assignment added, ended or withdrawn, held by its ID, the
 * person's internal ID, the role and the dates: never the person's name.
 * @param {string} changeKindCode one of `itemChangeKinds`
 * @param {{ id: unknown, personId: unknown, governanceRoleCode: string, effectiveFromDate: Date, effectiveToDate?: Date }} assignment
 * @returns {object}
 */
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

/**
 * What a new data asset's CREATED entry records (rules, section 5.4): the
 * title, description and owning organisation it was created with, and its
 * first Data Steward's assignment.
 * @param {{ titleName: string, description: string, organisationId: unknown, governanceAssignments: object[] }} dataAsset
 * @returns {{ attributeChanges: object[], itemChanges: object[] }}
 */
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

/**
 * A change history entry (BD6, A9): the kind of change, who made it (their
 * Entra Object ID), the role they acted in, when, and what changed.
 * @param {object} entry
 * @param {string} entry.changeTypeCode one of `changeTypes` in internal-codes.js
 * @param {{ userId: string, roleCode: string }} entry.madeBy
 * @param {Date} entry.now
 * @param {{ attributeChanges: object[], itemChanges: object[] }} entry.changes
 * @returns {object}
 */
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
