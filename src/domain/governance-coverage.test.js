import {
  governanceGapKinds,
  newGovernanceGaps
} from '#/domain/governance-coverage.js'

const day = (text) => new Date(`${text}T00:00:00.000Z`)
const TODAY = day('2026-12-02')
const OWNER_ID = '00000000-0000-4000-8000-0000000000c1'
const NEXT_OWNER_ID = '00000000-0000-4000-8000-0000000000c2'
const STEWARD_ID = '00000000-0000-4000-8000-0000000000c3'
const OTHER_STEWARD_ID = '00000000-0000-4000-8000-0000000000c4'

function assignment(personId, governanceRoleCode, period = {}) {
  return {
    id: `${personId}-${governanceRoleCode}-${period.from ?? 'first'}`,
    personId,
    governanceRoleCode,
    effectiveFromDate: day(period.from ?? '2026-01-01'),
    ...(period.to && { effectiveToDate: day(period.to) }),
    ...(period.withdrawn && { withdrawnFlag: true })
  }
}

function owner(period) {
  return assignment(OWNER_ID, 'DATA_OWNER', period)
}

function steward(period, personId = STEWARD_ID) {
  return assignment(personId, 'DATA_STEWARD', period)
}

function governed(...governanceAssignments) {
  return { governanceAssignments }
}

function gapsOf(before, after) {
  return newGovernanceGaps(before, after, { today: TODAY })
}

describe('#newGovernanceGaps (BQ26: every day from today on)', () => {
  const complete = governed(owner(), steward())

  test('a change that keeps a Data Owner and a Data Steward on every day breaks nothing', () => {
    expect(
      gapsOf(
        complete,
        governed(owner(), steward(), steward({}, OTHER_STEWARD_ID))
      )
    ).toEqual([])
  })

  test('a data asset with no assignments at all, before and after, breaks nothing new', () => {
    expect(gapsOf({}, {})).toEqual([])
  })

  test('ending its only Data Steward next month leaves no Data Steward from the day after', () => {
    expect(
      gapsOf(complete, governed(owner(), steward({ to: '2027-01-15' })))
    ).toEqual([
      { kind: governanceGapKinds.noDataSteward, from: day('2027-01-16') }
    ])
  })

  test('ending its only Data Steward today leaves none from tomorrow', () => {
    expect(
      gapsOf(complete, governed(owner(), steward({ to: '2026-12-02' })))
    ).toEqual([
      { kind: governanceGapKinds.noDataSteward, from: day('2026-12-03') }
    ])
  })

  test('withdrawing its only Data Steward leaves none from today (BQ13)', () => {
    expect(
      gapsOf(complete, governed(owner(), steward({ withdrawn: true })))
    ).toEqual([{ kind: governanceGapKinds.noDataSteward, from: TODAY }])
  })

  test('ending one Data Steward while another stays breaks nothing', () => {
    const before = governed(owner(), steward(), steward({}, OTHER_STEWARD_ID))
    const after = governed(
      owner(),
      steward({ to: '2027-01-15' }),
      steward({}, OTHER_STEWARD_ID)
    )

    expect(gapsOf(before, after)).toEqual([])
  })

  test('a Data Steward who starts the day after the other stops leaves no gap', () => {
    const before = governed(
      owner(),
      steward({ to: '2027-01-15' }),
      steward({ from: '2027-01-16' }, OTHER_STEWARD_ID)
    )
    const after = governed(
      owner(),
      steward({ to: '2027-01-10' }),
      steward({ from: '2027-01-11' }, OTHER_STEWARD_ID)
    )

    expect(gapsOf(before, after)).toEqual([])
  })

  test('ending its only Data Owner, with no later one, leaves no Data Owner for ever', () => {
    expect(
      gapsOf(complete, governed(owner({ to: '2027-03-31' }), steward()))
    ).toEqual([
      { kind: governanceGapKinds.noDataOwner, from: day('2027-04-01') }
    ])
  })

  test('withdrawing its only Data Owner leaves none from today', () => {
    expect(
      gapsOf(complete, governed(owner({ withdrawn: true }), steward()))
    ).toEqual([{ kind: governanceGapKinds.noDataOwner, from: TODAY }])
  })

  test('a new Data Owner who starts later than the day after the old one stops leaves a gap', () => {
    const after = governed(
      owner({ to: '2027-03-31' }),
      assignment(NEXT_OWNER_ID, 'DATA_OWNER', { from: '2027-04-05' }),
      steward()
    )

    expect(gapsOf(complete, after)).toEqual([
      { kind: governanceGapKinds.dataOwnerGap, from: day('2027-04-01') }
    ])
  })

  test('a new Data Owner who starts the day after the old one stops leaves no gap', () => {
    const after = governed(
      owner({ to: '2027-03-31' }),
      assignment(NEXT_OWNER_ID, 'DATA_OWNER', { from: '2027-04-01' }),
      steward()
    )

    expect(gapsOf(complete, after)).toEqual([])
  })

  test('2 Data Owners on the same day break the rule', () => {
    const after = governed(
      owner(),
      assignment(NEXT_OWNER_ID, 'DATA_OWNER', { from: '2027-04-01' }),
      steward()
    )

    expect(gapsOf(complete, after)).toEqual([
      { kind: governanceGapKinds.dataOwnerOverlap, from: day('2027-04-01') }
    ])
  })

  test('a gap only in the past, before today, isn’t checked', () => {
    const before = governed(
      owner({ to: '2026-03-31' }),
      assignment(NEXT_OWNER_ID, 'DATA_OWNER', { from: '2026-04-01' }),
      steward()
    )
    const after = governed(
      owner({ to: '2026-03-15' }),
      assignment(NEXT_OWNER_ID, 'DATA_OWNER', { from: '2026-04-01' }),
      steward()
    )

    expect(gapsOf(before, after)).toEqual([])
  })

  test('a problem the data asset already had isn’t new', () => {
    const before = governed(owner(), steward({ to: '2027-01-15' }))
    const after = governed(owner(), steward({ to: '2027-01-15' }))

    expect(gapsOf(before, after)).toEqual([])
  })

  test('moving an end date that already leaves a gap earlier newly breaks the days in between', () => {
    const before = governed(owner(), steward({ to: '2027-01-15' }))
    const after = governed(owner(), steward({ to: '2027-01-10' }))

    expect(gapsOf(before, after)).toEqual([
      { kind: governanceGapKinds.noDataSteward, from: day('2027-01-11') }
    ])
  })

  test('breaking both roles gives both, each once, in the order of their days', () => {
    const after = governed(
      owner({ to: '2027-03-31' }),
      steward({ to: '2027-01-15' })
    )

    expect(gapsOf(complete, after)).toEqual([
      { kind: governanceGapKinds.noDataSteward, from: day('2027-01-16') },
      { kind: governanceGapKinds.noDataOwner, from: day('2027-04-01') }
    ])
  })
})
