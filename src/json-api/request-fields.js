import Joi from 'joi'

import {
  MAX_ADDRESS_LENGTH,
  MAX_CODE_LENGTH,
  MAX_NAME_LENGTH,
  MAX_REVIEW_FREQUENCY_MONTHS,
  MAX_TEXT_LENGTH,
  MIN_REVIEW_FREQUENCY_MONTHS
} from '#/common/constants/limits.js'
import {
  BROKER_ADDRESS_SCHEMES,
  CODE_PATTERN,
  WEB_ADDRESS_SCHEMES
} from '#/common/constants/patterns.js'
import { searchTextProblems, tidySearchText } from '#/domain/people-searches.js'
import { isAddressWithScheme } from '#/domain/publication-checks.js'
import { tidySearchTerms } from '#/domain/search-words.js'
import { keywordLanguageCodes } from '#/reference-data/internal-codes.js'
import { isRealBusinessDate } from '#/repositories/business-dates.js'

// The Joi error type for an address that isn't an allowed web address. The
// service answers it with 400 INVALID_URI (rules, section 5.1)
export const NOT_A_WEB_ADDRESS = 'string.webAddress'

// The Joi error types for search text that's too short or too long. The
// service answers them with 400 SEARCH_TERMS_TOO_SHORT and
// SEARCH_TERMS_TOO_LONG (rules, section 10)
export const SEARCH_TEXT_TOO_SHORT = 'searchText.tooShort'
export const SEARCH_TEXT_TOO_LONG = 'searchText.tooLong'
const SEARCH_TEXT_NOT_ALLOWED = 'string.pattern.base'

// Joi's error types for empty text and a value of the wrong type
const EMPTY_TEXT = 'string.empty'
const NOT_TEXT = 'string.base'

const SEARCH_TEXT_ERROR_TYPES = Object.freeze({
  [searchTextProblems.tooShort]: SEARCH_TEXT_TOO_SHORT,
  [searchTextProblems.tooLong]: SEARCH_TEXT_TOO_LONG,
  [searchTextProblems.notAllowed]: SEARCH_TEXT_NOT_ALLOWED
})

function toSearchText(value, helpers) {
  const { text, problem } = tidySearchText(value)
  return problem ? helpers.error(SEARCH_TEXT_ERROR_TYPES[problem]) : text
}

// Search terms that are too long are the only problem they can have
function toSearchTerms(value, helpers) {
  const tidied = tidySearchTerms(value)
  return tidied.problem ? helpers.error(SEARCH_TEXT_TOO_LONG) : tidied.text
}

// Joi refuses empty text before the search text rules run: it's too short,
// not missing
function reportEmptyAsTooShort(problems) {
  for (const problem of problems) {
    if (problem.code === EMPTY_TEXT) {
      problem.code = SEARCH_TEXT_TOO_SHORT
    }
  }
  return problems
}

// The Joi error type for a keyword's language that isn't one the catalogue
// knows. The service answers it with 400 UNKNOWN_LANGUAGE (rules, section
// 5.1)
export const UNKNOWN_LANGUAGE = 'language.unknown'

// The Joi error types for a business date that isn't a date as YYYY-MM-DD,
// such as a date and time, and for one that isn't a real calendar date,
// such as 2026-02-30. The service answers them with 400 NOT_A_DATE and
// NOT_A_REAL_DATE (rules, section 5.1; S06)
export const NOT_A_DATE = 'date.notADate'
export const NOT_A_REAL_DATE = 'date.notARealDate'

// The Joi error types for a review frequency under 1 or over 120 months.
// The service answers them with 400 REVIEW_FREQUENCY_TOO_LOW and
// REVIEW_FREQUENCY_TOO_HIGH (rules, section 5.1; S06, D29)
export const REVIEW_FREQUENCY_TOO_LOW = 'reviewFrequency.tooLow'
export const REVIEW_FREQUENCY_TOO_HIGH = 'reviewFrequency.tooHigh'

// The Joi error type for a distribution's byte size under 0. The service
// answers it with 400 NEGATIVE_BYTE_SIZE: "the byte size cannot be
// negative" (rules, section 5.1; S18)
export const NEGATIVE_BYTE_SIZE = 'byteSize.negative'

// The Joi error type for more keywords than a data asset can hold. The
// service answers it with 400 TOO_MANY_ITEMS, in the prototype's tested
// words: "Enter 30 keywords or fewer" (A8)
export const TOO_MANY_KEYWORDS = 'keywords.tooMany'

const DATE_TEXT = /^\d{4}-\d{2}-\d{2}$/

/**
 * A Joi `error` function that gives Joi's errors of some types another
 * type, so the service answers them with that type's code. The schema
 * needs a message for each new type.
 * @param {Record<string, string>} newTypes each Joi type, and its new type
 * @returns {(problems: object[]) => object[]}
 */
export function reportAs(newTypes) {
  const typeFor = new Map(Object.entries(newTypes))

  return (problems) => {
    for (const problem of problems) {
      problem.code = typeFor.get(problem.code) ?? problem.code
    }
    return problems
  }
}

function toBusinessDateText(value, helpers) {
  if (!DATE_TEXT.test(value)) {
    return helpers.error(NOT_A_DATE)
  }
  return isRealBusinessDate(value) ? value : helpers.error(NOT_A_REAL_DATE)
}

// Joi checks the address is a URI with one of the schemes, and
// `isAddressWithScheme` holds it to the OpenAPI document's narrower
// `WebAddress` rules on its host and characters, so every address the
// service stores matches its own contract
function isAddressWithOneOf(schemes) {
  const uri = Joi.string().uri({ scheme: [...schemes] })

  return (value) =>
    uri.validate(value).error === undefined &&
    isAddressWithScheme(value, schemes)
}

// An address with one of these schemes, at most 2,048 characters. Anything
// else gets 400 INVALID_URI
function addressWithOneOf(schemes) {
  const isAllowed = isAddressWithOneOf(schemes)

  return Joi.string()
    .trim()
    .max(MAX_ADDRESS_LENGTH)
    .custom((value, helpers) =>
      isAllowed(value) ? value : helpers.error(NOT_A_WEB_ADDRESS)
    )
    .messages({ [NOT_A_WEB_ADDRESS]: '{{#label}} must be a web address' })
    .empty('')
}

// Characters a person can't see, or that change how the text around them
// is shown: format characters (zero-width, direction and tag characters,
// soft hyphens), lone surrogates, private use, line and paragraph
// separators, the braille blank, and every character Unicode says is drawn
// as nothing, assigned or not (Default_Ignorable_Code_Point: fillers,
// variation selectors and joiners), and the noncharacters Unicode keeps
// for a program's own use, such as U+FFFF, which sorts after every other
// character. They can hide text, make a value look like another, or show
// it reversed
const HIDDEN = String.raw`[\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}\u2800]|\p{Default_Ignorable_Code_Point}|\p{Noncharacter_Code_Point}`
// Anything typed text on one line can't hold: any control character
const NOT_IN_ONE_LINE = new RegExp(String.raw`\p{Cc}|${HIDDEN}`, 'u')
// Anything longer text can't hold: a control character other than a new
// line
const NOT_IN_LINES = new RegExp(String.raw`[^\P{Cc}\n]|${HIDDEN}`, 'u')
const LINE_BREAK = /\r\n?/g

// Text a person typed: trimmed and normalised to Unicode NFC (rules,
// section 5, step 6), so the same name always compares the same. Empty
// text counts as not sent, so a required member is reported as missing
function typedText(maxLength, notAllowed) {
  return Joi.string()
    .trim()
    .normalize('NFC')
    .max(maxLength)
    .pattern(notAllowed, { invert: true })
    .empty('')
}

/**
 * Joi schemas for the members of a request body, sharing the lengths and
 * patterns the database's validators use (data model, section 1). A
 * route adds `.required()` where a member is needed to save. Empty text
 * counts as not sent.
 */
export const requestFields = Object.freeze({
  // A code is kept exactly as typed, so it's never trimmed
  code: Joi.string().max(MAX_CODE_LENGTH).pattern(CODE_PATTERN).empty(''),
  // One line, such as a name, a version or a media type
  name: typedText(MAX_NAME_LENGTH, NOT_IN_ONE_LINE),
  // Longer text, such as a description, which can have line breaks. Each
  // is kept as a new line
  text: typedText(MAX_TEXT_LENGTH, NOT_IN_LINES).replace(LINE_BREAK, '\n'),
  // An `https` or `http` address (BQ24). Other schemes, such as
  // `javascript:`, are refused, so no address the service stores can run
  // a script where it's shown as a link
  webAddress: addressWithOneOf(WEB_ADDRESS_SCHEMES),
  // A distribution's broker reference (S18): an `https` or `http` address,
  // or one with a message broker's scheme, such as
  // `amqps://broker.example.gov.uk` (BQ24, A2). It's shown as text, never
  // as a link
  brokerAddress: addressWithOneOf(BROKER_ADDRESS_SCHEMES),
  // A distribution's size in bytes (S18): a whole number, 0 or more, sent
  // as a JSON number, never as text. A file can be bigger than 2 GB, so
  // any whole number JavaScript holds exactly is allowed; a larger one, a
  // fraction or text gets 400 INVALID_FORMAT
  byteSize: Joi.number()
    .strict()
    .integer()
    .min(0)
    .messages({ [NEGATIVE_BYTE_SIZE]: '{{#label}} cannot be negative' })
    .error(reportAs({ 'number.min': NEGATIVE_BYTE_SIZE })),
  // A keyword's language, as a 2-letter ISO 639-1 code: `en`, `cy`, `gd`
  // or `ga` (S14, Q18). Anything else, including empty text, is a language
  // the catalogue doesn't know
  languageCode: Joi.string()
    .valid(...keywordLanguageCodes)
    .messages({ [UNKNOWN_LANGUAGE]: '{{#label}} is not a recognised language' })
    .error(
      reportAs({
        'any.only': UNKNOWN_LANGUAGE,
        [NOT_TEXT]: UNKNOWN_LANGUAGE,
        [EMPTY_TEXT]: UNKNOWN_LANGUAGE
      })
    ),
  // A business date, as YYYY-MM-DD: never a date and time (S06), and a real
  // calendar date. It stays text: the route stores it as a date
  businessDate: Joi.string()
    .custom(toBusinessDateText)
    .messages({
      [NOT_A_DATE]: '{{#label}} must be a date as YYYY-MM-DD',
      [NOT_A_REAL_DATE]: '{{#label}} must be a real date'
    })
    .error(reportAs({ [NOT_TEXT]: NOT_A_DATE, [EMPTY_TEXT]: NOT_A_DATE })),
  // A data asset's review frequency: a whole number of months from 1 to 120
  // (S06, D29), sent as a JSON number, never as text
  reviewFrequency: Joi.number()
    .strict()
    .integer()
    .min(MIN_REVIEW_FREQUENCY_MONTHS)
    .max(MAX_REVIEW_FREQUENCY_MONTHS)
    .messages({
      // "month", as the least is 1 (S06)
      [REVIEW_FREQUENCY_TOO_LOW]: `{{#label}} must be at least ${MIN_REVIEW_FREQUENCY_MONTHS} month`,
      [REVIEW_FREQUENCY_TOO_HIGH]: `{{#label}} must be ${MAX_REVIEW_FREQUENCY_MONTHS} months or fewer`
    })
    .error(
      reportAs({
        'number.min': REVIEW_FREQUENCY_TOO_LOW,
        'number.max': REVIEW_FREQUENCY_TOO_HIGH
      })
    ),
  // Words to find in people's names, tidied (`tidySearchText`). Empty or
  // blank text is too short, not missing
  searchText: Joi.string()
    .custom(toSearchText)
    .messages({
      [SEARCH_TEXT_TOO_SHORT]: '{{#label}} is too short',
      [SEARCH_TEXT_TOO_LONG]: '{{#label}} is too long',
      [SEARCH_TEXT_NOT_ALLOWED]: '{{#label}} has characters a name never has'
    })
    .error(reportEmptyAsTooShort),
  // Words to find data assets by, tidied (`tidySearchTerms`). Empty or
  // blank terms find every data asset
  searchTerms: Joi.string()
    .allow('')
    .custom(toSearchTerms)
    .messages({ [SEARCH_TEXT_TOO_LONG]: '{{#label}} is too long' })
})

// Joi's error type for a member that's missing. The service answers it with
// 400 REQUIRED
const REQUIRED = 'any.required'

// Text that's empty once trimmed, or `null` where a value is expected
function isRemoval({ code, value }) {
  return code === EMPTY_TEXT || (code.endsWith('.base') && value === null)
}

function reportRemovalsAsRequired(problems) {
  for (const problem of problems) {
    if (isRemoval(problem)) {
      problem.code = REQUIRED
    }
  }
  return problems
}

/**
 * A member a change may send but can't remove, such as an organisation's
 * name. Empty text and `null` are reported as missing (400 REQUIRED),
 * as they are when the record is created, rather than being taken as
 * "not sent" and leaving the value as it was.
 * @param {Joi.Schema} schema
 * @returns {Joi.Schema}
 */
export function notRemovable(schema) {
  return schema.empty().error(reportRemovalsAsRequired)
}

/**
 * Optional text a change may remove (API, section 4.1): `null` removes it,
 * and so does text that's blank once trimmed, which is given as empty
 * text for the route to treat as `null`, so a cleared form field never
 * keeps its old value. On a new record, blank text counts as not sent.
 * @param {Joi.StringSchema} schema such as `requestFields.text`
 * @returns {Joi.Schema}
 */
export function removableText(schema) {
  return schema.empty().allow(null, '')
}
