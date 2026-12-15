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

export const NOT_A_WEB_ADDRESS = 'string.webAddress'

export const SEARCH_TEXT_TOO_SHORT = 'searchText.tooShort'
export const SEARCH_TEXT_TOO_LONG = 'searchText.tooLong'
const SEARCH_TEXT_NOT_ALLOWED = 'string.pattern.base'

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

function toSearchTerms(value, helpers) {
  const tidied = tidySearchTerms(value)
  return tidied.problem ? helpers.error(SEARCH_TEXT_TOO_LONG) : tidied.text
}

function reportEmptyAsTooShort(problems) {
  for (const problem of problems) {
    if (problem.code === EMPTY_TEXT) {
      problem.code = SEARCH_TEXT_TOO_SHORT
    }
  }
  return problems
}

export const UNKNOWN_LANGUAGE = 'language.unknown'

export const NOT_A_DATE = 'date.notADate'
export const NOT_A_REAL_DATE = 'date.notARealDate'

export const REVIEW_FREQUENCY_TOO_LOW = 'reviewFrequency.tooLow'
export const REVIEW_FREQUENCY_TOO_HIGH = 'reviewFrequency.tooHigh'

export const NEGATIVE_BYTE_SIZE = 'byteSize.negative'

export const TOO_MANY_KEYWORDS = 'keywords.tooMany'

const DATE_TEXT = /^\d{4}-\d{2}-\d{2}$/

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

function isAddressWithOneOf(schemes) {
  const uri = Joi.string().uri({ scheme: [...schemes] })

  return (value) =>
    uri.validate(value).error === undefined &&
    isAddressWithScheme(value, schemes)
}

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

const HIDDEN = String.raw`[\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}\u2800]|\p{Default_Ignorable_Code_Point}|\p{Noncharacter_Code_Point}`
const NOT_IN_ONE_LINE = new RegExp(String.raw`\p{Cc}|${HIDDEN}`, 'u')
const NOT_IN_LINES = new RegExp(String.raw`[^\P{Cc}\n]|${HIDDEN}`, 'u')
const LINE_BREAK = /\r\n?/g

function typedText(maxLength, notAllowed) {
  return Joi.string()
    .trim()
    .normalize('NFC')
    .max(maxLength)
    .pattern(notAllowed, { invert: true })
    .empty('')
}

export const requestFields = Object.freeze({
  code: Joi.string().max(MAX_CODE_LENGTH).pattern(CODE_PATTERN).empty(''),
  name: typedText(MAX_NAME_LENGTH, NOT_IN_ONE_LINE),
  text: typedText(MAX_TEXT_LENGTH, NOT_IN_LINES).replace(LINE_BREAK, '\n'),
  webAddress: addressWithOneOf(WEB_ADDRESS_SCHEMES),
  brokerAddress: addressWithOneOf(BROKER_ADDRESS_SCHEMES),
  byteSize: Joi.number()
    .strict()
    .integer()
    .min(0)
    .messages({ [NEGATIVE_BYTE_SIZE]: '{{#label}} cannot be negative' })
    .error(reportAs({ 'number.min': NEGATIVE_BYTE_SIZE })),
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
  businessDate: Joi.string()
    .custom(toBusinessDateText)
    .messages({
      [NOT_A_DATE]: '{{#label}} must be a date as YYYY-MM-DD',
      [NOT_A_REAL_DATE]: '{{#label}} must be a real date'
    })
    .error(reportAs({ [NOT_TEXT]: NOT_A_DATE, [EMPTY_TEXT]: NOT_A_DATE })),
  reviewFrequency: Joi.number()
    .strict()
    .integer()
    .min(MIN_REVIEW_FREQUENCY_MONTHS)
    .max(MAX_REVIEW_FREQUENCY_MONTHS)
    .messages({
      [REVIEW_FREQUENCY_TOO_LOW]: `{{#label}} must be at least ${MIN_REVIEW_FREQUENCY_MONTHS} month`,
      [REVIEW_FREQUENCY_TOO_HIGH]: `{{#label}} must be ${MAX_REVIEW_FREQUENCY_MONTHS} months or fewer`
    })
    .error(
      reportAs({
        'number.min': REVIEW_FREQUENCY_TOO_LOW,
        'number.max': REVIEW_FREQUENCY_TOO_HIGH
      })
    ),
  searchText: Joi.string()
    .custom(toSearchText)
    .messages({
      [SEARCH_TEXT_TOO_SHORT]: '{{#label}} is too short',
      [SEARCH_TEXT_TOO_LONG]: '{{#label}} is too long',
      [SEARCH_TEXT_NOT_ALLOWED]: '{{#label}} has characters a name never has'
    })
    .error(reportEmptyAsTooShort),
  searchTerms: Joi.string()
    .allow('')
    .custom(toSearchTerms)
    .messages({ [SEARCH_TEXT_TOO_LONG]: '{{#label}} is too long' })
})

const REQUIRED = 'any.required'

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

export function notRemovable(schema) {
  return schema.empty().error(reportRemovalsAsRequired)
}

export function removableText(schema) {
  return schema.empty().allow(null, '')
}
