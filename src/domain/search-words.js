// The words a data asset can be found by (rules, section 10; data model,
// section 3.10). Text is normalised to Unicode NFC and lower-cased (en-GB),
// and anything that isn't a letter, a combining mark or a number separates
// words, so search words, made the same way, always compare the same.

const WORD_SEPARATOR = /[^\p{L}\p{M}\p{N}]+/u
const SEARCH_LOCALE = 'en-GB'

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
