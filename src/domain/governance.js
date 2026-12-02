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

// The governance rules (S17; rules, sections 4, 4.2 and 6; data model,
// sections 3.1.2 and 3.1.3): who is responsible for a data asset, and for
// when. Only a catalogue administrator changes them (Q24). Data Owners
// and Data Stewards are registered people, and Data Custodians are
// organisations. Nothing is ever deleted (CAT-NFR-026): an assignment or
// custodianship is ended, or withdrawn if it was a mistake (BQ13).
//
// Pure functions, tested without a database. Values are in their stored
// form: internal IDs and codes as text, each item's `_id` as its `id`, and
// business dates as Dates. "Today" is the date in London, passed in.

/** The data asset's members that hold its assignments and custodians. */
export const ASSIGNMENTS = 'governanceAssignments'
export const CUSTODIANS = 'custodians'

/**
 * What can stop a governance change: its error code (rules, section 11),
 * or for the same key as a withdrawn assignment, which is answered with
 * ASSIGNMENT_OVERLAP in its own words.
 */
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

// How each way of breaking BQ26's rule is refused on a deprecated data
// asset (rules, section 4.2). 2 Data Owners at once is refused before
// this, as an overlap
const GAP_PROBLEMS = Object.freeze({
  [governanceGapKinds.noDataOwner]: governanceProblems.needsDataOwner,
  [governanceGapKinds.dataOwnerGap]: governanceProblems.dataOwnerGap,
  [governanceGapKinds.dataOwnerOverlap]: governanceProblems.dataOwnerOverlap,
  [governanceGapKinds.noDataSteward]: governanceProblems.needsDataSteward
})

const EFFECTIVE_TO_DATE = 'effectiveToDate'
const WITHDRAWN_FLAG = 'withdrawnFlag'

/**
 * A data asset's assignments or custodianships: none when it has no list.
 * @param {Record<string, unknown>} dataAsset
 * @param {string} member `ASSIGNMENTS` or `CUSTODIANS`
 * @returns {object[]}
 */
export function governanceItems(dataAsset, member) {
  return dataAsset[member] ?? []
}

function isWithdrawn(period) {
  return period.withdrawnFlag === true
}

function sameTime(first, second) {
  return first?.getTime() === second?.getTime()
}

/**
 * Whether a period's effective to date is before its effective from date
 * (S17: "the effective to date cannot be before the effective from date").
 * @param {{ effectiveFromDate: Date, effectiveToDate?: Date }} period
 * @returns {boolean}
 */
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

// The same person, role and start date: an assignment's key, unique in its
// data asset even when one was withdrawn (data model, section 3.1.2)
function hasSameKey(first, second) {
  return (
    holdsSameRole(first, second) &&
    sameTime(first.effectiveFromDate, second.effectiveFromDate)
  )
}

/**
 * What stops an assignment holding its period among the data asset's
 * others, if anything (S17; rules, section 6): Data Owner periods never
 * overlap (DATA_OWNER_OVERLAP), and the same person never holds the same
 * role in overlapping periods (ASSIGNMENT_OVERLAP), or twice from the same
 * date, even when one was withdrawn, because the person, role and start
 * date are its key (`sameKeyAsWithdrawn`). Withdrawn assignments are never
 * current, so their periods don't count (BQ13), and a withdrawn one has no
 * problem.
 * @param {object[]} assignments the data asset's assignments
 * @param {{ id?: string, personId: string, governanceRoleCode: string, effectiveFromDate: Date, effectiveToDate?: Date, withdrawnFlag?: boolean }} assignment
 *   a new one, or one of them as a change leaves it
 * @returns {string | null} one of `governanceProblems`, or `null`
 */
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

  // Only a withdrawn one can have the same key without overlapping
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

/**
 * What stops a new assignment being added, if anything, in the order of
 * the rules, section 5: its period (step 10, `assignmentPeriodProblem`),
 * then a full list (A8).
 * @param {{ governanceAssignments?: object[] }} dataAsset
 * @param {object} assignment
 * @returns {string | null} one of `governanceProblems`, or `null`
 */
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

/**
 * What stops a new custodianship being added, if anything: the same
 * organisation from the same date is there already, even withdrawn (data
 * model, section 3.1.3), then a full list (A8). Several Data Custodians
 * can be current together (S17).
 * @param {{ custodians?: object[] }} dataAsset
 * @param {{ organisationId: string, effectiveFromDate: Date }} custodian
 * @returns {string | null} one of `governanceProblems`, or `null`
 */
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

/**
 * What a change does to an assignment or custodianship (S17, BQ13): a new
 * effective to date, and a withdrawal. Nothing else ever changes, an end
 * date is never removed and a withdrawal never undone: the route refuses
 * those first. The values it already has change nothing (D40).
 * @param {{ effectiveToDate?: Date, withdrawnFlag?: boolean }} stored
 * @param {{ effectiveToDate?: Date, withdrawnFlag?: true }} requested
 * @returns {{ set: { effectiveToDate?: Date, withdrawnFlag?: true }, unset: string[] }}
 */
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

/**
 * An assignment or custodianship as a change leaves it.
 * @template T
 * @param {T} stored
 * @param {{ set: object }} changes from `changesToPeriod`
 * @returns {T}
 */
export function changedPeriod(stored, { set }) {
  return { ...stored, ...set }
}

/**
 * The data asset with this list of assignments or custodianships instead
 * of its own, to check what a change would do to it.
 * @param {Record<string, unknown>} dataAsset
 * @param {string} member `ASSIGNMENTS` or `CUSTODIANS`
 * @param {object[]} items
 * @returns {Record<string, unknown>}
 */
export function withGovernanceItems(dataAsset, member, items) {
  return { ...dataAsset, [member]: items }
}

/**
 * The data asset with one of its assignments or custodianships replaced.
 * @param {Record<string, unknown>} dataAsset
 * @param {string} member `ASSIGNMENTS` or `CUSTODIANS`
 * @param {{ id: string }} changed
 * @returns {Record<string, unknown>}
 */
export function withChangedItem(dataAsset, member, changed) {
  return withGovernanceItems(
    dataAsset,
    member,
    governanceItems(dataAsset, member).map((item) =>
      item.id === changed.id ? changed : item
    )
  )
}

/**
 * The Data Owner a change of Data Owner ends (D39): the current one, on
 * today, with no end date. With none, the change can't be made (409
 * NO_CURRENT_DATA_OWNER, REG-FR-088).
 * @param {{ governanceAssignments?: object[] }} dataAsset
 * @param {{ today: Date }} options
 * @returns {object | undefined}
 */
export function dataOwnerToChange(dataAsset, { today }) {
  return governanceItems(dataAsset, ASSIGNMENTS).find(
    (assignment) =>
      assignment.governanceRoleCode === governanceRoles.dataOwner &&
      hasNoEnd(assignment) &&
      isCurrentOn(assignment, today)
  )
}

/**
 * The dates of a change of Data Owner that are out of order (S17, D39),
 * each by the member the request sends: the current Data Owner's end date
 * can't be before their start, and the new Data Owner must start after
 * it.
 * @param {{ effectiveFromDate: Date }} current from `dataOwnerToChange`
 * @param {{ endDate: Date, startDate: Date }} change
 * @returns {{ member: string, message: string }[]}
 */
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

/**
 * What stops a change of Data Owner, if anything, once its dates are in
 * order (rules, sections 4.2 and 6; D39): the new Data Owner's period
 * overlapping another, a full list (A8), and on a deprecated data asset,
 * a new Data Owner who doesn't start the very day after the current one
 * stops, so catalogue users never see it without one.
 * @param {Record<string, unknown>} dataAsset
 * @param {{ ended: object, added: object }} change the current Data
 *   Owner's assignment as the change ends it, and the new one
 * @returns {string | null} one of `governanceProblems`, or `null`
 */
export function dataOwnerChangeProblem(dataAsset, { ended, added }) {
  // Ending the current Data Owner only shortens their period, so only the
  // new one's can overlap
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

/**
 * What a change to a data asset's assignments or custodians does to its
 * publication state (rules, sections 4.1 and 4.2). It's always material
 * (Q28), so a published data asset goes back to Draft. A deprecated one
 * must keep exactly 1 Data Owner and at least 1 Data Steward on every day
 * from today on (BQ26): a change that newly breaks that is refused with
 * the governance codes, DEPRECATED_NEEDS_DATA_OWNER,
 * DEPRECATED_NEEDS_DATA_STEWARD and DEPRECATED_DATA_OWNER_GAP, rather
 * than the publication checks', so the user is told what to do. Any other
 * publication check it would newly fail is refused as any change is.
 * @param {Record<string, unknown>} stored the data asset as saved
 * @param {Record<string, unknown>} after the data asset after the change
 * @param {{ today: Date }} options
 * @returns {{ governanceRefusals: string[] } | { refusals: object[] } | { material: boolean, returnedToDraft: boolean }}
 */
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

// The member changes a change history entry records of an item: its new
// end date, with the old one, and its withdrawal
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

/**
 * What a change history entry records of an assignment added, ended,
 * re-dated or withdrawn (data model, section 3.11): its ID, the person's
 * internal ID, the role and the dates, never the person's name, and for
 * a change, each member it changed with its old and new values.
 * @param {string} changeKindCode one of `itemChangeKinds`
 * @param {object} assignment as it was before the change, or as added
 * @param {{ changes?: { set: object } }} [options] for a change, from
 *   `changesToPeriod`
 * @returns {{ attributeChanges: object[], itemChanges: object[] }}
 */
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

/**
 * What a change history entry records of a custodianship, as for an
 * assignment: its ID, the organisation's internal ID and the dates.
 * @param {string} changeKindCode one of `itemChangeKinds`
 * @param {object} custodian as it was before the change, or as added
 * @param {{ changes?: { set: object } }} [options]
 * @returns {{ attributeChanges: object[], itemChanges: object[] }}
 */
export function custodianHistoryChanges(
  changeKindCode,
  custodian,
  { changes } = {}
) {
  return itemChangeOf(changeKindCode, custodian, changes, custodianItemChange)
}

/**
 * The kind of change history entry a change to an item makes: WITHDRAWN
 * when it withdraws it, otherwise CHANGED.
 * @param {{ set: object }} changes from `changesToPeriod`
 * @returns {string} one of `itemChangeKinds`
 */
export function periodChangeKind({ set }) {
  return set[WITHDRAWN_FLAG] === true
    ? itemChangeKinds.withdrawn
    : itemChangeKinds.changed
}
