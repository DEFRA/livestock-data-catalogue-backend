import {
  currentOn,
  dayAfter,
  isCurrentOn,
  periodsOverlap
} from '#/domain/periods.js'

function day(text) {
  return new Date(`${text}T00:00:00.000Z`)
}

const TODAY = day('2027-03-31')

describe('#periods', () => {
  describe('S17: current on a date', () => {
    test.each([
      ['starts today', { effectiveFromDate: TODAY }, true],
      [
        'ends today',
        { effectiveFromDate: day('2027-01-01'), effectiveToDate: TODAY },
        true
      ],
      ['has no end date', { effectiveFromDate: day('2020-01-01') }, true],
      [
        'has a null end date',
        { effectiveFromDate: day('2020-01-01'), effectiveToDate: null },
        true
      ],
      ['starts tomorrow', { effectiveFromDate: day('2027-04-01') }, false],
      [
        'ended yesterday',
        {
          effectiveFromDate: day('2027-01-01'),
          effectiveToDate: day('2027-03-30')
        },
        false
      ],
      [
        'was withdrawn, even though its dates include today (BQ13)',
        { effectiveFromDate: day('2027-01-01'), withdrawnFlag: true },
        false
      ],
      [
        'is not withdrawn',
        { effectiveFromDate: day('2027-01-01'), withdrawnFlag: false },
        true
      ]
    ])('a period that %s', (_scenario, period, current) => {
      expect(isCurrentOn(period, TODAY)).toBe(current)
    })

    test('"no longer the Data Steward from 2027-04-01" after an end date of 2027-03-31', () => {
      const period = {
        effectiveFromDate: day('2026-01-01'),
        effectiveToDate: day('2027-03-31')
      }

      expect(isCurrentOn(period, day('2027-03-31'))).toBe(true)
      expect(isCurrentOn(period, day('2027-04-01'))).toBe(false)
    })

    test('keeps only the periods current on the date, in order', () => {
      const current = { effectiveFromDate: day('2027-01-01') }
      const future = { effectiveFromDate: day('2027-06-01') }
      const alsoCurrent = { effectiveFromDate: day('2026-01-01') }

      expect(currentOn([current, future, alsoCurrent], TODAY)).toEqual([
        current,
        alsoCurrent
      ])
    })
  })

  describe('overlaps', () => {
    test.each([
      [
        'one ends the day before the other starts',
        { effectiveFromDate: day('2027-01-01'), effectiveToDate: TODAY },
        { effectiveFromDate: day('2027-04-01') },
        false
      ],
      [
        'one ends the day the other starts',
        { effectiveFromDate: day('2027-01-01'), effectiveToDate: TODAY },
        { effectiveFromDate: TODAY },
        true
      ],
      [
        'both have no end date',
        { effectiveFromDate: day('2027-01-01') },
        { effectiveFromDate: day('2030-01-01') },
        true
      ],
      [
        'the later one has no end date and the earlier ended before it',
        {
          effectiveFromDate: day('2020-01-01'),
          effectiveToDate: day('2020-12-31')
        },
        { effectiveFromDate: day('2021-01-01') },
        false
      ],
      [
        'one lies inside the other',
        {
          effectiveFromDate: day('2027-01-01'),
          effectiveToDate: day('2027-12-31')
        },
        {
          effectiveFromDate: day('2027-03-01'),
          effectiveToDate: day('2027-03-02')
        },
        true
      ]
    ])('%s', (_scenario, first, second, overlap) => {
      expect(periodsOverlap(first, second)).toBe(overlap)
      expect(periodsOverlap(second, first)).toBe(overlap)
    })
  })

  describe('S17: the day after an end date', () => {
    test.each([
      ['2027-03-31', '2027-04-01'],
      ['2027-12-31', '2028-01-01'],
      ['2028-02-28', '2028-02-29'],
      ['2027-03-27', '2027-03-28']
    ])('a period ended on %s stops being current on %s', (end, next) => {
      expect(dayAfter(day(end))).toEqual(day(next))
      expect(
        isCurrentOn(
          { effectiveFromDate: day('2027-01-01'), effectiveToDate: day(end) },
          dayAfter(day(end))
        )
      ).toBe(false)
    })
  })
})
