import { MAX_DATA_ASSET_LIST_ITEMS } from '#/common/constants/limits.js'
import { stateEffectOf } from '#/domain/data-asset-changes.js'
import {
  governanceGapKinds,
  newGovernanceGaps
} from '#/domain/governance-coverage.js'
import {
  assignmentItemChange,
  attributeChange
} from '#/domain/material-changes.js'
import {
  dayAfter,
  hasNoEnd,
  isCurrentOn,
  periodsOverlap
} from '#/domain/periods.js'
import {
  governanceRoles,
  itemChangeKinds,
  publicationStates
} from '#/reference-data/internal-codes.js'

export const ASSIGNMENTS = 'governanceAssignments'
export const CUSTODIANS = 'custodians'

export const governanceProblems = Object.freeze({
  dataOwnerOverlap: 'DATA_OWNER_OVERLAP',
  assignmentOverlap: 'ASSIGNMENT_OVERLAP',
  sameKeyAsWithdrawn: 'SAME_KEY_AS_WITHDRAWN',
  custodianAlreadyFromDate: 'CUSTODIAN_ALREADY_FROM_DATE',
  listFull: 'LIST_FULL',
  needsDataOwner: 'DEPRECATED_NEEDS_DATA_OWNER',
  needsDataSteward: 'DEPRECATED_NEEDS_DATA_STEWARD',
  dataOwnerGap: 'DEPRECATED_DATA_OWNER_GAP'
})

const GAP_PROBLEMS = Object.freeze({
  [governanceGapKinds.noDataOwner]: governanceProblems.needsDataOwner,
  [governanceGapKinds.dataOwnerGap]: governanceProblems.dataOwnerGap,
  [governanceGapKinds.dataOwnerOverlap]: governanceProblems.dataOwnerOverlap,
  [governanceGapKinds.noDataSteward]: governanceProblems.needsDataSteward
})

const EFFECTIVE_TO_DATE = 'effectiveToDate'
const WITHDRAWN_FLAG = 'withdrawnFlag'

export function governanceItems(dataAsset, member) {
  return dataAsset[member] ?? []
}

function isWithdrawn(period) {
  return period.withdrawnFlag === true
}

function sameTime(first, second) {
  return first?.getTime() === second?.getTime()
}

export function endsBeforeItStarts({ effectiveFromDate, effectiveToDate }) {
  return (
    effectiveToDate instanceof Date &&
    effectiveToDate.getTime() < effectiveFromDate.getTime()
  )
}

function holdsSameRole(first, second) {
  return (
    first.personId === second.personId &&
    first.governanceRoleCode === second.governanceRoleCode
  )
}

function hasSameKey(first, second) {
  return (
    holdsSameRole(first, second) &&
    sameTime(first.effectiveFromDate, second.effectiveFromDate)
  )
}

export function assignmentPeriodProblem(assignments, assignment) {
  if (isWithdrawn(assignment)) {
    return null
  }

  const others = assignments.filter(({ id }) => id !== assignment.id)
  const overlapping = others.filter(
    (other) => !isWithdrawn(other) && periodsOverlap(other, assignment)
  )

  if (
    assignment.governanceRoleCode === governanceRoles.dataOwner &&
    overlapping.some(
      ({ governanceRoleCode }) =>
        governanceRoleCode === governanceRoles.dataOwner
    )
  ) {
    return governanceProblems.dataOwnerOverlap
  }

  if (overlapping.some((other) => holdsSameRole(other, assignment))) {
    return governanceProblems.assignmentOverlap
  }

  return others.some((other) => hasSameKey(other, assignment))
    ? governanceProblems.sameKeyAsWithdrawn
    : null
}

function isListFull(dataAsset, member) {
  return (
    governanceItems(dataAsset, member).length >=
    MAX_DATA_ASSET_LIST_ITEMS[member]
  )
}

export function addAssignmentProblem(dataAsset, assignment) {
  const problem = assignmentPeriodProblem(
    governanceItems(dataAsset, ASSIGNMENTS),
    assignment
  )
  if (problem) {
    return problem
  }

  return isListFull(dataAsset, ASSIGNMENTS) ? governanceProblems.listFull : null
}

export function addCustodianProblem(dataAsset, custodian) {
  const fromSameDate = governanceItems(dataAsset, CUSTODIANS).some(
    (other) =>
      other.organisationId === custodian.organisationId &&
      sameTime(other.effectiveFromDate, custodian.effectiveFromDate)
  )
  if (fromSameDate) {
    return governanceProblems.custodianAlreadyFromDate
  }

  return isListFull(dataAsset, CUSTODIANS) ? governanceProblems.listFull : null
}

export function changesToPeriod(stored, requested) {
  const set = {}

  if (
    requested.effectiveToDate instanceof Date &&
    !sameTime(stored.effectiveToDate, requested.effectiveToDate)
  ) {
    set[EFFECTIVE_TO_DATE] = requested.effectiveToDate
  }
  if (requested.withdrawnFlag === true && !isWithdrawn(stored)) {
    set[WITHDRAWN_FLAG] = true
  }

  return { set, unset: [] }
}

export function changedPeriod(stored, { set }) {
  return { ...stored, ...set }
}

export function withGovernanceItems(dataAsset, member, items) {
  return { ...dataAsset, [member]: items }
}

export function withChangedItem(dataAsset, member, changed) {
  return withGovernanceItems(
    dataAsset,
    member,
    governanceItems(dataAsset, member).map((item) =>
      item.id === changed.id ? changed : item
    )
  )
}

export function dataOwnerToChange(dataAsset, { today }) {
  return governanceItems(dataAsset, ASSIGNMENTS).find(
    (assignment) =>
      assignment.governanceRoleCode === governanceRoles.dataOwner &&
      hasNoEnd(assignment) &&
      isCurrentOn(assignment, today)
  )
}

export function dataOwnerChangeDateProblems(current, { endDate, startDate }) {
  return [
    ...(endsBeforeItStarts({ ...current, effectiveToDate: endDate })
      ? [
          {
            member: 'currentDataOwnerEffectiveToDate',
            message:
              "The current Data Owner's effective to date cannot be before their effective from date"
          }
        ]
      : []),
    ...(startDate.getTime() > endDate.getTime()
      ? []
      : [
          {
            member: 'newDataOwnerEffectiveFromDate',
            message:
              "The new Data Owner's effective from date must be after the current Data Owner's effective to date"
          }
        ])
  ]
}

export function dataOwnerChangeProblem(dataAsset, { ended, added }) {
  const problem = addAssignmentProblem(
    withChangedItem(dataAsset, ASSIGNMENTS, ended),
    added
  )
  if (problem) {
    return problem
  }

  const startsTheDayAfter = sameTime(
    added.effectiveFromDate,
    dayAfter(ended.effectiveToDate)
  )
  return dataAsset.publicationStateCode === publicationStates.deprecated &&
    !startsTheDayAfter
    ? governanceProblems.dataOwnerGap
    : null
}

export function governanceChangeEffect(stored, after, { today }) {
  if (stored.publicationStateCode === publicationStates.deprecated) {
    const governanceRefusals = newGovernanceGaps(stored, after, {
      today
    }).map(({ kind }) => GAP_PROBLEMS[kind])
    if (governanceRefusals.length > 0) {
      return { governanceRefusals }
    }
  }

  return stateEffectOf(stored, after, { material: true, today })
}

function periodMemberChanges(stored, changes) {
  const after = changedPeriod(stored, changes)
  return Object.keys(changes.set).map((field) =>
    attributeChange(field, stored[field], after[field])
  )
}

function itemChangeOf(changeKindCode, item, changes, describe) {
  const after = changes ? changedPeriod(item, changes) : item

  return {
    attributeChanges: [],
    itemChanges: [
      {
        ...describe(changeKindCode, after),
        ...(changes && {
          attributeChanges: periodMemberChanges(item, changes)
        })
      }
    ]
  }
}

export function assignmentHistoryChanges(
  changeKindCode,
  assignment,
  { changes } = {}
) {
  return itemChangeOf(changeKindCode, assignment, changes, assignmentItemChange)
}

function custodianItemChange(changeKindCode, custodian) {
  return {
    memberName: CUSTODIANS,
    changeKindCode,
    itemId: custodian.id,
    organisationId: custodian.organisationId,
    effectiveFromDate: custodian.effectiveFromDate,
    ...(custodian.effectiveToDate && {
      effectiveToDate: custodian.effectiveToDate
    })
  }
}

export function custodianHistoryChanges(
  changeKindCode,
  custodian,
  { changes } = {}
) {
  return itemChangeOf(changeKindCode, custodian, changes, custodianItemChange)
}

export function periodChangeKind({ set }) {
  return set[WITHDRAWN_FLAG] === true
    ? itemChangeKinds.withdrawn
    : itemChangeKinds.changed
}
