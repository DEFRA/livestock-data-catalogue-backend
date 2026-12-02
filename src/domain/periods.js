import { MILLISECONDS_IN_A_DAY } from '#/common/constants/time.js'

// Periods of governance assignments and custodianships (S17; rules, section
// 1). Dates are business dates as stored: a Date at 00:00 UTC on its day.
// "Today" is the date in London (`todayInLondon`), passed in, so callers
// and tests control the clock.

function timeOf(date) {
  return date.getTime()
}

/**
 * Whether a period has no effective to date: it runs on for ever.
 * @param {{ effectiveToDate?: Date | null }} period
 * @returns {boolean}
 */
export function hasNoEnd(period) {
  return period.effectiveToDate === undefined || period.effectiveToDate === null
}

/**
 * Whether a period is current on a date: the date is on or after its
 * effective from date, and on or before its effective to date, or it has
 * none. A withdrawn assignment or custodianship is never current (BQ13).
 * @param {{ effectiveFromDate: Date, effectiveToDate?: Date | null, withdrawnFlag?: boolean }} period
 * @param {Date} date
 * @returns {boolean}
 */
export function isCurrentOn(period, date) {
  return (
    period.withdrawnFlag !== true &&
    timeOf(period.effectiveFromDate) <= timeOf(date) &&
    (hasNoEnd(period) || timeOf(date) <= timeOf(period.effectiveToDate))
  )
}

/**
 * The periods that are current on a date.
 * @template {{ effectiveFromDate: Date, effectiveToDate?: Date | null, withdrawnFlag?: boolean }} T
 * @param {T[]} periods
 * @param {Date} date
 * @returns {T[]}
 */
export function currentOn(periods, date) {
  return periods.filter((period) => isCurrentOn(period, date))
}

/**
 * Whether 2 periods share at least one day. A period with no effective to
 * date runs on for ever. Withdrawn periods count by their dates: the
 * governance rules decide whether a withdrawn one matters.
 * @param {{ effectiveFromDate: Date, effectiveToDate?: Date | null }} first
 * @param {{ effectiveFromDate: Date, effectiveToDate?: Date | null }} second
 * @returns {boolean}
 */
export function periodsOverlap(first, second) {
  const firstStartsInTime =
    hasNoEnd(second) ||
    timeOf(first.effectiveFromDate) <= timeOf(second.effectiveToDate)
  const secondStartsInTime =
    hasNoEnd(first) ||
    timeOf(second.effectiveFromDate) <= timeOf(first.effectiveToDate)

  return firstStartsInTime && secondStartsInTime
}

/**
 * The day after a date: the first day a period ended on that date is no
 * longer current (S17: "no longer the Data Steward from 2027-04-01" after
 * an end date of 2027-03-31).
 * @param {Date} date
 * @returns {Date}
 */
export function dayAfter(date) {
  return new Date(timeOf(date) + MILLISECONDS_IN_A_DAY)
}
