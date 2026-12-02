// The words a data asset can be found by (rules, section 10; data model,
// section 3.10). Text is normalised to Unicode NFC and lower-cased (en-GB),
// and anything that isn't a letter, a combining mark or a number separates
// words, so search words, made the same way, always compare the same.

const WORD_SEPARATOR = /[^\p{L}\p{M}\p{N}]+/u
/** The locale search words are lower-cased in, and lists sorted by. */
export const SEARCH_LOCALE = 'en-GB'

// Search terms are at most 100 characters once tidied, and never more than
// 400 as sent (rules, section 10; the OpenAPI document)
export const MAX_SEARCH_TERMS_LENGTH = 100
export const MAX_SENT_SEARCH_TERMS_LENGTH = 400

const WHITE_SPACE = /\s+/g
const SPACE = ' '
// Every character that means something in a regular expression
const PATTERN_CHARACTERS = /[$()*+.?[\\\]^{|}]/g

/** What can be wrong with search terms. */
export const searchTermsProblems = Object.freeze({ tooLong: 'tooLong' })

/**
 * The distinct words in some text, in the order they first appear.
 * @param {string} text
 * @returns {string[]}
 */
export function wordsOf(text) {
  return [
    ...new Set(
      text
        .normalize('NFC')
        .toLocaleLowerCase(SEARCH_LOCALE)
        // Lower-casing can leave a letter and a mark NFC joins, such as a
        // capital W and a ring, so the words are normalised again: the
        // words of a word are always that word
        .normalize('NFC')
        .split(WORD_SEPARATOR)
        .filter((word) => word !== '')
    )
  ]
}

/**
 * A data asset's search words: every distinct word in its title,
 * description and keywords, and separately the words of its title and of
 * its keywords, which rank title and keyword matches first.
 * @param {{ titleName: string, description: string, keywordNames?: string[] }} dataAsset
 * @returns {{ systemSearchWords: string[], systemSearchTitleWords: string[], systemSearchKeywordWords: string[] }}
 */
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

/**
 * Search terms as the search uses them: trimmed, with runs of white space
 * made single, and normalised to Unicode NFC (rules, section 10). Or what's
 * wrong with them: more than 100 characters once tidied, counting each
 * character once however JavaScript stores it, or more than 400 as sent.
 * @param {string} sent the terms as sent
 * @returns {{ text: string } | { problem: string }}
 */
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

/**
 * The pattern a search word becomes (rules, section 10): anchored to the
 * start of a word and escaped, so it only ever matches the literal text at
 * the start of a data asset's word. "move" finds "movement", but "old"
 * doesn't find "holding". Words from `wordsOf` hold only letters, marks and
 * numbers, so escaping is a second line of defence.
 * @param {string} word one of `wordsOf`'s words
 * @returns {string}
 */
export function wordStartPattern(word) {
  const escaped = word.replaceAll(PATTERN_CHARACTERS, String.raw`\$&`)
  return `^${escaped}`
}
