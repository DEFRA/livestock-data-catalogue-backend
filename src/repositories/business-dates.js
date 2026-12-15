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
  date.setUTCFullYear(year, month - 1, day)
  return date
}

export function businessDateFromText(text) {
  const date = realDateOf(text)

  if (!date) {
    throw new TypeError('A business date must be a real date as YYYY-MM-DD')
  }

  return date
}

function realDateOf(text) {
  const parts = BUSINESS_DATE_PATTERN.exec(text)
  const date = parts && utcMidnight(...parts.slice(1).map(Number))

  return date?.toISOString().slice(0, BUSINESS_DATE_TEXT_LENGTH) === text
    ? date
    : null
}

export function isRealBusinessDate(text) {
  return realDateOf(text) !== null
}

export function businessDateToText(date) {
  return date.toISOString().slice(0, BUSINESS_DATE_TEXT_LENGTH)
}

export function todayInLondon(now) {
  const parts = Object.fromEntries(
    londonCalendarDate
      .formatToParts(now)
      .map(({ type, value }) => [type, Number(value)])
  )

  return utcMidnight(parts.year, parts.month, parts.day)
}
