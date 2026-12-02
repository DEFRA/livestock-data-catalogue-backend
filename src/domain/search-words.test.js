import {
  MAX_SEARCH_TERMS_LENGTH,
  searchTermsProblems,
  searchWordsOf,
  tidySearchTerms,
  wordStartPattern,
  wordsOf
} from '#/domain/search-words.js'

const TOO_LONG = { problem: searchTermsProblems.tooLong }

describe('#search words', () => {
  test('lower-cases text and splits it at anything that is not a letter, mark or number', () => {
    expect(wordsOf('Animal Movements (2026): cattle/sheep & goats')).toEqual([
      'animal',
      'movements',
      '2026',
      'cattle',
      'sheep',
      'goats'
    ])
  })

  test('keeps each word once, and keeps Welsh and accented letters', () => {
    expect(wordsOf('Gwartheg gwartheg Café')).toEqual(['gwartheg', 'café'])
  })

  test('makes the same word from composed and decomposed accents (NFC)', () => {
    expect(wordsOf('cafe\u0301')).toEqual(wordsOf('caf\u00e9'))
  })

  test.each(['W\u030A', 'Y\u030A', 'J\u030C', 'T\u0308'])(
    'gives words that are their own words, even when lower-casing leaves a letter and a mark NFC joins (%j)',
    (text) => {
      const [word] = wordsOf(text)

      expect(wordsOf(word)).toEqual([word])
      expect(word).toBe(word.normalize('NFC'))
    }
  )

  test('has no words in text with none', () => {
    expect(wordsOf(' - ')).toEqual([])
  })

  test('gives a data asset’s words, and its title’s and keywords’ separately', () => {
    expect(
      searchWordsOf({
        titleName: 'Example Animal Movements',
        description: 'Movements of cattle between holdings',
        keywordNames: ['cattle', 'Holding register']
      })
    ).toEqual({
      systemSearchWords: [
        'example',
        'animal',
        'movements',
        'of',
        'cattle',
        'between',
        'holdings',
        'holding',
        'register'
      ],
      systemSearchTitleWords: ['example', 'animal', 'movements'],
      systemSearchKeywordWords: ['cattle', 'holding', 'register']
    })
  })

  test('a data asset with no keywords has no keyword words', () => {
    expect(
      searchWordsOf({ titleName: 'Example', description: 'Text' })
        .systemSearchKeywordWords
    ).toEqual([])
  })
})

describe('#search terms', () => {
  test('trims the terms and makes runs of white space single', () => {
    expect(tidySearchTerms('   animal \t  deaths  ')).toEqual({
      text: 'animal deaths'
    })
  })

  test('normalises the terms to NFC, so accents compare however they are typed', () => {
    expect(tidySearchTerms('dw\u0302r')).toEqual({ text: 'd\u0175r' })
  })

  test('accepts search terms of 100 characters', () => {
    expect(tidySearchTerms('a'.repeat(MAX_SEARCH_TERMS_LENGTH))).toEqual({
      text: 'a'.repeat(MAX_SEARCH_TERMS_LENGTH)
    })
  })

  test('refuses search terms of 101 characters', () => {
    expect(tidySearchTerms('a'.repeat(MAX_SEARCH_TERMS_LENGTH + 1))).toEqual(
      TOO_LONG
    )
  })

  test('counts the length after removing extra spaces', () => {
    const terms = `  ${'a'.repeat(50)}    ${'b'.repeat(49)}  `

    expect(tidySearchTerms(terms)).toEqual({
      text: `${'a'.repeat(50)} ${'b'.repeat(49)}`
    })
  })

  test('counts characters, not the code units JavaScript stores them in', () => {
    expect(tidySearchTerms('🐄'.repeat(100))).toEqual({
      text: '🐄'.repeat(100)
    })
    expect(tidySearchTerms('🐄'.repeat(101))).toEqual(TOO_LONG)
  })

  test('refuses more than 400 characters as sent, even when tidying would shorten them', () => {
    expect(tidySearchTerms(`a${' '.repeat(400)}`)).toEqual(TOO_LONG)
    expect(tidySearchTerms(`a${' '.repeat(399)}`)).toEqual({ text: 'a' })
  })

  test('gives empty terms for blank ones', () => {
    expect(tidySearchTerms('   ')).toEqual({ text: '' })
  })
})

describe('#word start patterns', () => {
  test('anchors a word to the start of a word', () => {
    const pattern = new RegExp(wordStartPattern('move'), 'u')

    expect(pattern.test('movement')).toBe(true)
    expect(pattern.test('remove')).toBe(false)
  })

  test('"old" does not find "holding"', () => {
    const pattern = new RegExp(wordStartPattern('old'), 'u')

    expect(['holding', 'holdings'].some((word) => pattern.test(word))).toBe(
      false
    )
  })

  test('treats every regular expression character as plain text', () => {
    const word = String.raw`a.*+?^$(){}[]|\b`
    const pattern = new RegExp(wordStartPattern(word), 'u')

    expect(pattern.test(word)).toBe(true)
    expect(pattern.test('aaaa')).toBe(false)
    expect(wordStartPattern(word)).toBe(
      String.raw`^a\.\*\+\?\^\$\(\)\{\}\[\]\|\\b`
    )
  })
})
