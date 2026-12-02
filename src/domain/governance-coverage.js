import { currentOn, dayAfter } from '#/domain/periods.js'
import { governanceRoles } from '#/reference-data/internal-codes.js'

// Whether a data asset has the people it needs on every day from today on
// (rules, section 4.2; BQ26): exactly 1 Data Owner and at least 1 Data
// Steward each day. A deprecated data asset, which catalogue users can
// still see, must never be left without them on a date that's already
// set, so a change that would newly leave a day without them is refused.
// Every path that changes a deprecated data asset uses this one rule.
//
// Pure functions of the data asset before and after a change, and today's
// date in London, passed in. Dates are business dates as stored: a Date
// at 00:00 UTC on its day.

/** How a change can newly break a deprecated data asset's governance. */
export const governanceGapKinds = Object.freeze({
  // No Data Owner from a day on, for ever
  noDataOwner: 'NO_DATA_OWNER',
  // No Data Owner for a time, then a later one
  dataOwnerGap: 'DATA_OWNER_GAP',
  // More than 1 Data Owner on a day
  dataOwnerOverlap: 'DATA_OWNER_OVERLAP',
  // No Data Steward on a day
  noDataSteward: 'NO_DATA_STEWARD'
})

/** How many Data Owners a data asset has on a day: exactly 1 (S17). */
export const ONE_DATA_OWNER = 1

function assignmentsOf(dataAsset) {
  return dataAsset.governanceAssignments ?? []
}

// The days from today on when anyone's assignment starts or stops. Who
// holds each role changes only on these days, so checking them, and
// today, checks every day from today on: the last one's people stay for
// ever
function daysToCheck(dataAssets, today) {
  const times = new Set([today.getTime()])

  for (const assignment of dataAssets.flatMap(assignmentsOf)) {
    const starts = assignment.effectiveFromDate
    const stopped =
      assignment.effectiveToDate && dayAfter(assignment.effectiveToDate)
    for (const date of [starts, stopped]) {
      if (date && date.getTime() >= today.getTime()) {
        times.add(date.getTime())
      }
    }
  }

  return [...times]
    .sort((first, second) => first - second)
    .map((time) => new Date(time))
}

function holdersOn(dataAsset, roleCode, day) {
  return currentOn(assignmentsOf(dataAsset), day).filter(
    (assignment) => assignment.governanceRoleCode === roleCode
  ).length
}

function peopleOn(dataAsset, day) {
  return {
    owners: holdersOn(dataAsset, governanceRoles.dataOwner, day),
    stewards: holdersOn(dataAsset, governanceRoles.dataSteward, day)
  }
}

// What's wrong with a Data Owner count on a day, if anything, and whether
// a later day has one again
function ownerGapKind(owners, hasLaterOwner) {
  if (owners > ONE_DATA_OWNER) {
    return governanceGapKinds.dataOwnerOverlap
  }
  return hasLaterOwner
    ? governanceGapKinds.dataOwnerGap
    : governanceGapKinds.noDataOwner
}

/**
 * The ways a change newly breaks the rule that every day from today on has
 * exactly 1 Data Owner and at least 1 Data Steward (BQ26): only days that
 * met it before the change and don't after it count, so a change never
 * fails for a problem it didn't make. Each kind is given once, with the
 * first day it happens. Withdrawn assignments are never current (BQ13).
 * @param {{ governanceAssignments?: object[] }} before the data asset
 *   before the change
 * @param {{ governanceAssignments?: object[] }} after the data asset after
 *   the change
 * @param {{ today: Date }} options
 * @returns {{ kind: string, from: Date }[]} in the order of the days
 */
export function newGovernanceGaps(before, after, { today }) {
  const days = daysToCheck([before, after], today)
  const counts = days.map((day) => ({
    day,
    before: peopleOn(before, day),
    after: peopleOn(after, day)
  }))
  const gaps = new Map()

  counts.forEach(({ day, before: was, after: is }, index) => {
    if (is.owners !== ONE_DATA_OWNER && was.owners === ONE_DATA_OWNER) {
      const hasLaterOwner = counts
        .slice(index + 1)
        .some((later) => later.after.owners > 0)
      const kind = ownerGapKind(is.owners, hasLaterOwner)
      if (!gaps.has(kind)) {
        gaps.set(kind, day)
      }
    }
    if (
      is.stewards === 0 &&
      was.stewards > 0 &&
      !gaps.has(governanceGapKinds.noDataSteward)
    ) {
      gaps.set(governanceGapKinds.noDataSteward, day)
    }
  })

  return [...gaps].map(([kind, from]) => ({ kind, from }))
}
