import { searchWordsOf, wordsOf } from '#/domain/search-words.js'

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
