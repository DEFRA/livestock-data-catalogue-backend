import Joi from 'joi'

import {
  MAX_ADDRESS_LENGTH,
  MAX_CODE_LENGTH,
  MAX_NAME_LENGTH,
  MAX_TEXT_LENGTH
} from '#/common/constants/limits.js'
import {
  BROKEN_PERCENT_ENCODING_PATTERN,
  CODE_PATTERN,
  WEB_ADDRESS_PATTERN
} from '#/common/constants/patterns.js'
import { searchTextProblems, tidySearchText } from '#/domain/people-searches.js'
import { tidySearchTerms } from '#/domain/search-words.js'
import { keywordLanguageCodes } from '#/reference-data/internal-codes.js'

// The Joi error type for an address that isn't an allowed web address. The
// service answers it with 400 INVALID_URI (rules, section 5.1)
export const NOT_A_WEB_ADDRESS = 'string.webAddress'

// The Joi error types for search text that's too short or too long. The
// service answers them with 400 SEARCH_TERMS_TOO_SHORT and
// SEARCH_TERMS_TOO_LONG (rules, section 10)
export const SEARCH_TEXT_TOO_SHORT = 'searchText.tooShort'
export const SEARCH_TEXT_TOO_LONG = 'searchText.tooLong'
const SEARCH_TEXT_NOT_ALLOWED = 'string.pattern.base'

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
    if (problem.code === 'string.empty') {
      problem.code = SEARCH_TEXT_TOO_SHORT
    }
  }
  return problems
}

const WEB_ADDRESS_SCHEMES = ['https', 'http']

// The Joi error type for a keyword's language that isn't one the catalogue
// knows. The service answers it with 400 UNKNOWN_LANGUAGE (rules, section
// 5.1)
export const UNKNOWN_LANGUAGE = 'language.unknown'

// Gives Joi's errors of these types another type, so the service answers
// them with that type's code
function reportAs(type, fromTypes) {
  return (problems) => {
    for (const problem of problems) {
      if (fromTypes.includes(problem.code)) {
        problem.code = type
      }
    }
    return problems
  }
}

// Joi checks the address is a URI, and the patterns hold it to the OpenAPI
// document's narrower `WebAddress`, so every address the service stores
// matches its own contract
const webAddressRules = Joi.string()
  .uri({ scheme: WEB_ADDRESS_SCHEMES })
  .pattern(WEB_ADDRESS_PATTERN)
  .pattern(BROKEN_PERCENT_ENCODING_PATTERN, { invert: true })

function isWebAddress(value) {
  return webAddressRules.validate(value).error === undefined
}

// Characters a person can't see, or that change how the text around them
// is shown: format characters (zero-width, direction and tag characters,
// soft hyphens), lone surrogates, private use, line and paragraph
// separators, the braille blank, and every character Unicode says is drawn
// as nothing, assigned or not (Default_Ignorable_Code_Point: fillers,
// variation selectors and joiners). They can hide text, make a value look
// like another, or show it reversed
const HIDDEN = String.raw`[\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}\u2800]|\p{Default_Ignorable_Code_Point}`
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
  webAddress: Joi.string()
    .trim()
    .max(MAX_ADDRESS_LENGTH)
    .custom((value, helpers) =>
      isWebAddress(value) ? value : helpers.error(NOT_A_WEB_ADDRESS)
    )
    .messages({ [NOT_A_WEB_ADDRESS]: '{{#label}} must be a web address' })
    .empty(''),
  // A keyword's language, as a 2-letter ISO 639-1 code: `en`, `cy`, `gd`
  // or `ga` (S14, Q18). Anything else, including empty text, is a language
  // the catalogue doesn't know
  languageCode: Joi.string()
    .valid(...keywordLanguageCodes)
    .messages({ [UNKNOWN_LANGUAGE]: '{{#label}} is not a recognised language' })
    .error(
      reportAs(UNKNOWN_LANGUAGE, ['any.only', 'string.base', 'string.empty'])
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
  return code === 'string.empty' || (code.endsWith('.base') && value === null)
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
