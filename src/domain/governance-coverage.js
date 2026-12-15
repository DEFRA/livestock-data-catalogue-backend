import { currentOn, dayAfter } from '#/domain/periods.js'
import { governanceRoles } from '#/reference-data/internal-codes.js'

export const governanceGapKinds = Object.freeze({
  noDataOwner: 'NO_DATA_OWNER',
  dataOwnerGap: 'DATA_OWNER_GAP',
  dataOwnerOverlap: 'DATA_OWNER_OVERLAP',
  noDataSteward: 'NO_DATA_STEWARD'
})

export const ONE_DATA_OWNER = 1

function assignmentsOf(dataAsset) {
  return dataAsset.governanceAssignments ?? []
}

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

function ownerGapKind(owners, hasLaterOwner) {
  if (owners > ONE_DATA_OWNER) {
    return governanceGapKinds.dataOwnerOverlap
  }
  return hasLaterOwner
    ? governanceGapKinds.dataOwnerGap
    : governanceGapKinds.noDataOwner
}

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
