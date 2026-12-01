// The rules for the words a user types to find people by name (rules,
// section 10; BD17). Pure functions of values, so they're tested without a
// database or Microsoft Graph.

// At least 2 and at most 100 characters once tidied, and never more than
// 200 as sent (API, section 6.3)
export const MIN_SEARCH_TEXT_LENGTH = 2
export const MAX_SEARCH_TEXT_LENGTH = 100
export const MAX_SENT_SEARCH_TEXT_LENGTH = 200

// Letters, combining marks, digits, spaces, full stops, apostrophes
// (straight and curly) and hyphens: everything a name holds, and nothing
// that means something in a Microsoft Graph search
const SEARCH_TEXT_PATTERN = /^[\p{L}\p{M}\p{N} .'’-]*$/u
const RUNS_OF_SPACES = / {2,}/g
const SPACE = ' '

/** What can be wrong with search text. */
export const searchTextProblems = Object.freeze({
  tooShort: 'tooShort',
  tooLong: 'tooLong',
  notAllowed: 'notAllowed'
})

/**
 * Search text as the search uses it: trimmed, with runs of spaces made
 * single, and normalised to Unicode NFC, so the same words always search
 * the same way (rules, section 10). Or what's wrong with it.
 * @param {string} sent the text as sent
 * @returns {{ text: string } | { problem: string }}
 */
export function tidySearchText(sent) {
  if (sent.length > MAX_SENT_SEARCH_TEXT_LENGTH) {
    return { problem: searchTextProblems.tooLong }
  }

  if (!SEARCH_TEXT_PATTERN.test(sent)) {
    return { problem: searchTextProblems.notAllowed }
  }

  const text = sent.trim().replaceAll(RUNS_OF_SPACES, SPACE).normalize('NFC')

  if (text.length < MIN_SEARCH_TEXT_LENGTH) {
    return { problem: searchTextProblems.tooShort }
  }

  if (text.length > MAX_SEARCH_TEXT_LENGTH) {
    return { problem: searchTextProblems.tooLong }
  }

  return { text }
}

/**
 * The words in tidied search text, each of which a name must have a word
 * starting with.
 * @param {string} text from `tidySearchText`
 * @returns {string[]}
 */
export function searchWords(text) {
  return text.split(SPACE).filter((word) => word !== '')
}
