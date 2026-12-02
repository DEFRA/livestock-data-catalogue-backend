// Business dates, such as a data asset's creation date, are dates, not dates
// and times (S06, Q30). Each is stored as a BSON Date at 00:00:00.000 UTC on
// its calendar day, and shown in the API as YYYY-MM-DD (data model, section
// 1). "Today" is the calendar date in London.

const BUSINESS_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const BUSINESS_DATE_TEXT_LENGTH = 'YYYY-MM-DD'.length
const LONDON_TIME_ZONE = 'Europe/London'

const londonCalendarDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: LONDON_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
})

function utcMidnight(year, month, day) {
  const date = new Date(0)
  // setUTCFullYear, unlike Date.UTC, reads years 0 to 99 as they are
  date.setUTCFullYear(year, month - 1, day)
  return date
}

/**
 * The stored form of a business date given as YYYY-MM-DD. Routes validate
 * dates before they reach a repository, so text that isn't a real calendar
 * date, such as 2026-02-30, is a coding mistake and throws.
 * @param {string} text
 * @returns {Date}
 */
export function businessDateFromText(text) {
  const date = realDateOf(text)

  if (!date) {
    throw new TypeError('A business date must be a real date as YYYY-MM-DD')
  }

  return date
}

// The date text names, or `null` if it isn't a real date as YYYY-MM-DD
function realDateOf(text) {
  const parts = BUSINESS_DATE_PATTERN.exec(text)
  const date = parts && utcMidnight(...parts.slice(1).map(Number))

  return date?.toISOString().slice(0, BUSINESS_DATE_TEXT_LENGTH) === text
    ? date
    : null
}

/**
 * Whether text is a real calendar date as YYYY-MM-DD, so 2026-02-30 isn't.
 * @param {string} text
 * @returns {boolean}
 */
export function isRealBusinessDate(text) {
  return realDateOf(text) !== null
}

/**
 * A stored business date as the API shows it: YYYY-MM-DD.
 * @param {Date} date
 * @returns {string}
 */
export function businessDateToText(date) {
  return date.toISOString().slice(0, BUSINESS_DATE_TEXT_LENGTH)
}

/**
 * Today's date in London at the given moment, in its stored form. Pass the
 * moment in, so callers and tests control the clock.
 * @param {Date} now
 * @returns {Date}
 */
export function todayInLondon(now) {
  const parts = Object.fromEntries(
    londonCalendarDate
      .formatToParts(now)
      .map(({ type, value }) => [type, Number(value)])
  )

  return utcMidnight(parts.year, parts.month, parts.day)
}
