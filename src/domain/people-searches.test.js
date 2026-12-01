import {
  searchTextProblems,
  searchWords,
  tidySearchText
} from '#/domain/people-searches.js'

describe('#tidySearchText', () => {
  test.each([
    ['Example', 'Example'],
    ['  Example   Owner  ', 'Example Owner'],
    ["O'Brien-Smith", "O'Brien-Smith"],
    ['O’Brien J.', 'O’Brien J.'],
    ['Jo', 'Jo'],
    // "e" and a combining acute accent become one "é" (NFC)
    ['Rene\u0301e', 'Renée'],
    ['Zoë 2', 'Zoë 2']
  ])('tidies %j to %j', (sent, text) => {
    expect(tidySearchText(sent)).toEqual({ text })
  })

  test.each([
    ['nothing', ''],
    ['only spaces', '    '],
    ['one character', 'J'],
    ['one character with spaces around it', '  J  ']
  ])(
    'says search text with %s is too short: "Enter at least 2 characters"',
    (_scenario, sent) => {
      expect(tidySearchText(sent)).toEqual({
        problem: searchTextProblems.tooShort
      })
    }
  )

  test.each([
    ['only hyphens', '- -'],
    ['only full stops and apostrophes', ". ' ."],
    ['one letter and a hyphen', 'a -'],
    ['one letter between full stops', '- a .']
  ])(
    'says search text with %s, which leaves fewer than 2 characters to find, is too short',
    (_scenario, sent) => {
      expect(tidySearchText(sent)).toEqual({
        problem: searchTextProblems.tooShort
      })
    }
  )

  test('says search text over 100 characters is too long', () => {
    expect(tidySearchText('e'.repeat(101))).toEqual({
      problem: searchTextProblems.tooLong
    })
  })

  test('allows 100 characters once tidied, even with spaces around them', () => {
    const sent = `   ${'e'.repeat(100)}   `

    expect(tidySearchText(sent)).toEqual({ text: 'e'.repeat(100) })
  })

  test('says search text over 200 characters as sent is too long, even if it is mostly spaces', () => {
    expect(tidySearchText(`Jo${' '.repeat(199)}`)).toEqual({
      problem: searchTextProblems.tooLong
    })
  })

  test.each([
    ['a double quote', 'Example"'],
    ['a backslash', 'Example\\'],
    ['an asterisk', 'Ex*'],
    ['brackets', 'Ex (Owner)'],
    ['a colon', 'displayName:Ex'],
    ['a tab', 'Example\tOwner'],
    ['a new line', 'Example\nOwner'],
    ['a zero-width space', 'Ex\u200Bample'],
    ['an at sign', 'example@example.gov.uk']
  ])('refuses search text with %s', (_scenario, sent) => {
    expect(tidySearchText(sent)).toEqual({
      problem: searchTextProblems.notAllowed
    })
  })
})

describe('#searchWords', () => {
  test('gives each word', () => {
    expect(searchWords('Example Owner Jo')).toEqual(['Example', 'Owner', 'Jo'])
  })

  test('gives one word for one word', () => {
    expect(searchWords('Example')).toEqual(['Example'])
  })

  test('leaves out a word with no letter or digit, such as a hyphen between names', () => {
    expect(searchWords("Example - Owner ' J.")).toEqual([
      'Example',
      'Owner',
      'J.'
    ])
  })
})
