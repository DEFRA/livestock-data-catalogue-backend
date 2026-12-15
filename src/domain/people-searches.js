export const MIN_SEARCH_TEXT_LENGTH = 2
export const MAX_SEARCH_TEXT_LENGTH = 100
export const MAX_SENT_SEARCH_TEXT_LENGTH = 200

const SEARCH_TEXT_PATTERN = /^[\p{L}\p{M}\p{N} .'’-]*$/u
const RUNS_OF_SPACES = / {2,}/g
const SPACE = ' '
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u

export const searchTextProblems = Object.freeze({
  tooShort: 'tooShort',
  tooLong: 'tooLong',
  notAllowed: 'notAllowed'
})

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

  if (searchWords(text).join(SPACE).length < MIN_SEARCH_TEXT_LENGTH) {
    return { problem: searchTextProblems.tooShort }
  }

  return { text }
}

export function searchWords(text) {
  return text.split(SPACE).filter((word) => LETTER_OR_DIGIT.test(word))
}
