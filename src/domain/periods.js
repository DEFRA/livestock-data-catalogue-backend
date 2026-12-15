import { MILLISECONDS_IN_A_DAY } from '#/common/constants/time.js'

function timeOf(date) {
  return date.getTime()
}

export function hasNoEnd(period) {
  return period.effectiveToDate === undefined || period.effectiveToDate === null
}

export function isCurrentOn(period, date) {
  return (
    period.withdrawnFlag !== true &&
    timeOf(period.effectiveFromDate) <= timeOf(date) &&
    (hasNoEnd(period) || timeOf(date) <= timeOf(period.effectiveToDate))
  )
}

export function currentOn(periods, date) {
  return periods.filter((period) => isCurrentOn(period, date))
}

export function periodsOverlap(first, second) {
  const firstStartsInTime =
    hasNoEnd(second) ||
    timeOf(first.effectiveFromDate) <= timeOf(second.effectiveToDate)
  const secondStartsInTime =
    hasNoEnd(first) ||
    timeOf(second.effectiveFromDate) <= timeOf(first.effectiveToDate)

  return firstStartsInTime && secondStartsInTime
}

export function dayAfter(date) {
  return new Date(timeOf(date) + MILLISECONDS_IN_A_DAY)
}
