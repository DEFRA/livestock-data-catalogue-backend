const WORD_SEPARATOR = /[^\p{L}\p{M}\p{N}]+/u
export const SEARCH_LOCALE = 'en-GB'

export const MAX_SEARCH_TERMS_LENGTH = 100
export const MAX_SENT_SEARCH_TERMS_LENGTH = 400

const WHITE_SPACE = /\s+/g
const SPACE = ' '
const PATTERN_CHARACTERS = /[$()*+.?[\\\]^{|}]/g

export const searchTermsProblems = Object.freeze({ tooLong: 'tooLong' })

export function wordsOf(text) {
  return [
    ...new Set(
      text
        .normalize('NFC')
        .toLocaleLowerCase(SEARCH_LOCALE)
        .normalize('NFC')
        .split(WORD_SEPARATOR)
        .filter((word) => word !== '')
    )
  ]
}

export function searchWordsOf({ titleName, description, keywordNames = [] }) {
  const systemSearchTitleWords = wordsOf(titleName)
  const systemSearchKeywordWords = wordsOf(keywordNames.join(' '))

  return {
    systemSearchWords: [
      ...new Set([
        ...systemSearchTitleWords,
        ...wordsOf(description),
        ...systemSearchKeywordWords
      ])
    ],
    systemSearchTitleWords,
    systemSearchKeywordWords
  }
}

export function tidySearchTerms(sent) {
  if (sent.length > MAX_SENT_SEARCH_TERMS_LENGTH) {
    return { problem: searchTermsProblems.tooLong }
  }

  const text = sent.trim().replaceAll(WHITE_SPACE, SPACE).normalize('NFC')

  if ([...text].length > MAX_SEARCH_TERMS_LENGTH) {
    return { problem: searchTermsProblems.tooLong }
  }

  return { text }
}

export function wordStartPattern(word) {
  const escaped = word.replaceAll(PATTERN_CHARACTERS, String.raw`\$&`)
  return `^${escaped}`
}
