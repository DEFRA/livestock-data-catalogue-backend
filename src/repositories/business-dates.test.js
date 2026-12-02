import {
  businessDateFromText,
  isRealBusinessDate,
  businessDateToText,
  todayInLondon
} from '#/repositories/business-dates.js'

describe('#business dates', () => {
  test('stores a date as midnight UTC on that calendar day', () => {
    expect(businessDateFromText('2026-03-29')).toEqual(
      new Date('2026-03-29T00:00:00.000Z')
    )
  })

  test('shows a stored date as YYYY-MM-DD', () => {
    expect(businessDateToText(new Date('2026-10-25T00:00:00.000Z'))).toBe(
      '2026-10-25'
    )
  })

  test('accepts 29 February in a leap year', () => {
    expect(businessDateToText(businessDateFromText('2028-02-29'))).toBe(
      '2028-02-29'
    )
  })

  test('reads years before 100 as they are', () => {
    expect(businessDateFromText('0099-12-31').getUTCFullYear()).toBe(99)
  })

  test.each([
    ['a day that does not exist', '2026-02-30'],
    ['29 February outside a leap year', '2027-02-29'],
    ['a 13th month', '2026-13-01'],
    ['a date and time', '2026-03-29T00:00:00Z'],
    ['a date in another order', '29/03/2026'],
    ['no leading zeros', '2026-3-9'],
    ['empty text', '']
  ])('refuses %s', (_description, text) => {
    expect(() => businessDateFromText(text)).toThrow(
      'A business date must be a real date as YYYY-MM-DD'
    )
  })

  describe('today in London', () => {
    test.each([
      [
        'in winter, when London is on UTC',
        '2026-12-31T23:30:00.000Z',
        '2026-12-31'
      ],
      [
        'in summer, just before midnight UTC, when London has moved to the next day',
        '2026-06-30T23:30:00.000Z',
        '2026-07-01'
      ],
      [
        'in summer, just after midnight in London',
        '2026-07-01T23:00:00.000Z',
        '2026-07-02'
      ],
      [
        'in summer, just before midnight in London',
        '2026-07-01T22:59:59.999Z',
        '2026-07-01'
      ],
      [
        'on the day the clocks go forward',
        '2026-03-29T00:30:00.000Z',
        '2026-03-29'
      ],
      [
        'on the night the clocks go back',
        '2026-10-24T23:30:00.000Z',
        '2026-10-25'
      ]
    ])('is the London calendar date %s', (_description, now, today) => {
      expect(todayInLondon(new Date(now))).toEqual(
        new Date(`${today}T00:00:00.000Z`)
      )
    })
  })
})

describe('#isRealBusinessDate', () => {
  test.each([
    ['2028-02-29', true],
    ['2026-02-29', false],
    ['2026-02-30', false],
    ['2026-13-01', false],
    ['2026-1-1', false],
    ['2026-01-01T00:00:00Z', false]
  ])('%j is %s', (text, expected) => {
    expect(isRealBusinessDate(text)).toBe(expected)
  })
})
