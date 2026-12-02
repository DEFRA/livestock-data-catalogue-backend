import {
  ASSIGNMENTS,
  CUSTODIANS,
  addAssignmentProblem,
  addCustodianProblem,
  assignmentHistoryChanges,
  assignmentPeriodProblem,
  changedPeriod,
  changesToPeriod,
  custodianHistoryChanges,
  dataOwnerChangeDateProblems,
  dataOwnerChangeProblem,
  dataOwnerToChange,
  endsBeforeItStarts,
  governanceChangeEffect,
  periodChangeKind,
  withChangedItem
} from '#/domain/governance.js'

const day = (text) => new Date(`${text}T00:00:00.000Z`)
const TODAY = day('2026-12-02')
const OWNER_ID = '00000000-0000-4000-8000-0000000000d1'
const NEXT_OWNER_ID = '00000000-0000-4000-8000-0000000000d2'
const STEWARD_ID = '00000000-0000-4000-8000-0000000000d3'
const OTHER_STEWARD_ID = '00000000-0000-4000-8000-0000000000d4'
const ORGANISATION_ID = '00000000-0000-4000-8000-0000000000d5'
const OTHER_ORGANISATION_ID = '00000000-0000-4000-8000-0000000000d6'

let nextId = 0
function newItemId() {
  nextId += 1
  return `00000000-0000-4000-8000-${String(nextId).padStart(12, '0')}`
}

function assignment(personId, governanceRoleCode, period = {}) {
  return {
    id: period.id ?? newItemId(),
    personId,
    governanceRoleCode,
    effectiveFromDate: day(period.from ?? '2026-01-01'),
    ...(period.to && { effectiveToDate: day(period.to) }),
    ...(period.withdrawn && { withdrawnFlag: true })
  }
}

const owner = (period) => assignment(OWNER_ID, 'DATA_OWNER', period)
const nextOwner = (period) => assignment(NEXT_OWNER_ID, 'DATA_OWNER', period)
const steward = (period, personId = STEWARD_ID) =>
  assignment(personId, 'DATA_STEWARD', period)

function custodian(organisationId, period = {}) {
  return {
    id: period.id ?? newItemId(),
    organisationId,
    effectiveFromDate: day(period.from ?? '2026-01-01'),
    ...(period.to && { effectiveToDate: day(period.to) }),
    ...(period.withdrawn && { withdrawnFlag: true })
  }
}

function dataAsset(publicationStateCode, fields = {}) {
  return {
    publicationStateCode,
    governanceAssignments: [owner(), steward()],
    ...fields
  }
}

function many(count, make) {
  return Array.from({ length: count }, (_, index) => make(index))
}

describe('#governance (S17)', () => {
  describe('Reject an effective to date before the effective from date', () => {
    test.each([
      ['before', '2026-12-31', true],
      ['the same day', '2027-01-01', false],
      ['after', '2027-01-02', false],
      ['none', undefined, false]
    ])('an effective to date %s its start: %s', (_scenario, to, refused) => {
      expect(
        endsBeforeItStarts({
          effectiveFromDate: day('2027-01-01'),
          ...(to && { effectiveToDate: day(to) })
        })
      ).toBe(refused)
    })
  })

  describe('#assignmentPeriodProblem', () => {
    test('Only one current Data Owner at a time: a Data Owner whose period overlaps another gets DATA_OWNER_OVERLAP', () => {
      expect(
        assignmentPeriodProblem([owner()], nextOwner({ from: '2027-04-01' }))
      ).toBe('DATA_OWNER_OVERLAP')
    })

    test('a Data Owner who starts after the other stops is allowed', () => {
      expect(
        assignmentPeriodProblem(
          [owner({ to: '2027-03-31' })],
          nextOwner({ from: '2027-04-01' })
        )
      ).toBeNull()
    })

    test('An end date moved so 2 Data Owners would overlap gets DATA_OWNER_OVERLAP', () => {
      const ending = owner({ to: '2027-03-31' })
      const following = nextOwner({ from: '2027-04-01' })

      expect(
        assignmentPeriodProblem([ending, following], {
          ...ending,
          effectiveToDate: day('2027-04-01')
        })
      ).toBe('DATA_OWNER_OVERLAP')
    })

    test('Several Data Stewards may be current together', () => {
      expect(
        assignmentPeriodProblem([steward()], steward({}, OTHER_STEWARD_ID))
      ).toBeNull()
    })

    test('the same person can’t hold the same role in overlapping periods: ASSIGNMENT_OVERLAP', () => {
      expect(
        assignmentPeriodProblem(
          [steward({ to: '2027-06-30' })],
          steward({ from: '2027-06-01' })
        )
      ).toBe('ASSIGNMENT_OVERLAP')
    })

    test('the same person can hold the same role again after their period ends', () => {
      expect(
        assignmentPeriodProblem(
          [steward({ to: '2027-06-30' })],
          steward({ from: '2027-07-01' })
        )
      ).toBeNull()
    })

    test('the same person can be the Data Owner and a Data Steward at once', () => {
      expect(
        assignmentPeriodProblem([owner()], assignment(OWNER_ID, 'DATA_STEWARD'))
      ).toBeNull()
    })

    test('A withdrawn assignment is never current: a Data Owner from the same date as a withdrawn one is allowed (BQ13)', () => {
      expect(
        assignmentPeriodProblem([owner({ withdrawn: true })], nextOwner())
      ).toBeNull()
    })

    test('the same person, role and start date as a withdrawn assignment is the same key: sameKeyAsWithdrawn', () => {
      expect(
        assignmentPeriodProblem([steward({ withdrawn: true })], steward())
      ).toBe('SAME_KEY_AS_WITHDRAWN')
    })

    test('withdrawing one of 2 stored with the same key is allowed, so a mistake can be corrected', () => {
      const first = steward({ id: 'f-8' })
      const second = steward({ id: 'f-9' })

      expect(
        assignmentPeriodProblem([first, second], {
          ...second,
          withdrawnFlag: true
        })
      ).toBeNull()
    })

    test('an assignment is never compared with itself, and a withdrawn one has no problem', () => {
      const stored = owner({ id: 'f-1' })

      expect(assignmentPeriodProblem([stored], stored)).toBeNull()
      expect(
        assignmentPeriodProblem([stored, nextOwner({ from: '2026-06-01' })], {
          ...stored,
          withdrawnFlag: true
        })
      ).toBeNull()
    })
  })

  describe('#addAssignmentProblem', () => {
    test('a data asset with 200 assignments is full: LIST_FULL (A8)', () => {
      const full = dataAsset('DRAFT', {
        governanceAssignments: many(200, (index) =>
          steward({ withdrawn: true, from: '2026-01-01' }, `${index}`)
        )
      })

      expect(addAssignmentProblem(full, steward({}, OTHER_STEWARD_ID))).toBe(
        'LIST_FULL'
      )
    })

    test('an overlap is reported before a full list', () => {
      const full = dataAsset('DRAFT', {
        governanceAssignments: [
          owner(),
          ...many(199, (index) => steward({ withdrawn: true }, `${index}`))
        ]
      })

      expect(addAssignmentProblem(full, nextOwner())).toBe('DATA_OWNER_OVERLAP')
    })

    test('a data asset with no assignments has room', () => {
      expect(addAssignmentProblem({}, owner())).toBeNull()
    })
  })

  describe('#addCustodianProblem', () => {
    test('Assign an Organisation as Data Custodian: several can be current together', () => {
      expect(
        addCustodianProblem(
          { custodians: [custodian(ORGANISATION_ID)] },
          custodian(OTHER_ORGANISATION_ID)
        )
      ).toBeNull()
    })

    test('a data asset with no custodians has room', () => {
      expect(addCustodianProblem({}, custodian(ORGANISATION_ID))).toBeNull()
    })

    test.each([
      ['current', {}],
      ['withdrawn', { withdrawn: true }]
    ])(
      'the same organisation from the same date as a %s one gets CUSTODIAN_ALREADY_FROM_DATE',
      (_scenario, period) => {
        expect(
          addCustodianProblem(
            { custodians: [custodian(ORGANISATION_ID, period)] },
            custodian(ORGANISATION_ID)
          )
        ).toBe('CUSTODIAN_ALREADY_FROM_DATE')
      }
    )

    test('the same organisation from another date is allowed', () => {
      expect(
        addCustodianProblem(
          { custodians: [custodian(ORGANISATION_ID, { to: '2026-12-31' })] },
          custodian(ORGANISATION_ID, { from: '2027-01-01' })
        )
      ).toBeNull()
    })

    test('a data asset with 50 custodians is full: LIST_FULL (A8)', () => {
      const custodians = many(50, (index) =>
        custodian(ORGANISATION_ID, {
          from: `2026-01-${String((index % 28) + 1).padStart(2, '0')}`,
          id: `c-${index}`
        })
      )

      expect(
        addCustodianProblem({ custodians }, custodian(OTHER_ORGANISATION_ID))
      ).toBe('LIST_FULL')
    })
  })

  describe('End an assignment, change its end date or withdraw it', () => {
    test('a new end date is a change', () => {
      expect(
        changesToPeriod(steward(), { effectiveToDate: day('2027-03-31') })
      ).toEqual({ set: { effectiveToDate: day('2027-03-31') }, unset: [] })
    })

    test('the end date it already has changes nothing (D40)', () => {
      expect(
        changesToPeriod(steward({ to: '2027-03-31' }), {
          effectiveToDate: day('2027-03-31')
        })
      ).toEqual({ set: {}, unset: [] })
    })

    test('withdrawing it is a change, once', () => {
      expect(changesToPeriod(steward(), { withdrawnFlag: true })).toEqual({
        set: { withdrawnFlag: true },
        unset: []
      })
      expect(
        changesToPeriod(steward({ withdrawn: true }), { withdrawnFlag: true })
      ).toEqual({ set: {}, unset: [] })
    })

    test('it can be ended and withdrawn in one change, and nothing else changes', () => {
      const stored = steward()
      const changes = changesToPeriod(stored, {
        effectiveToDate: day('2027-03-31'),
        withdrawnFlag: true
      })

      expect(changedPeriod(stored, changes)).toEqual({
        ...stored,
        effectiveToDate: day('2027-03-31'),
        withdrawnFlag: true
      })
      expect(periodChangeKind(changes)).toBe('WITHDRAWN')
      expect(
        periodChangeKind({ set: { effectiveToDate: day('2027-03-31') } })
      ).toBe('CHANGED')
    })

    test('withChangedItem replaces only the changed item', () => {
      const first = steward({ id: 'f-2' })
      const second = owner({ id: 'f-3' })
      const changed = { ...first, effectiveToDate: day('2027-03-31') }

      expect(
        withChangedItem(
          { governanceAssignments: [first, second] },
          ASSIGNMENTS,
          changed
        ).governanceAssignments
      ).toEqual([changed, second])
      expect(withChangedItem({}, CUSTODIANS, changed).custodians).toEqual([])
    })
  })

  describe('D39: change the Data Owner', () => {
    test('the Data Owner to change is the current one with no end date', () => {
      const current = owner()
      expect(
        dataOwnerToChange(
          { governanceAssignments: [steward(), current] },
          { today: TODAY }
        )
      ).toBe(current)
    })

    test('a Data Owner stored with a null end date has no end date', () => {
      const current = { ...owner(), effectiveToDate: null }

      expect(
        dataOwnerToChange(
          { governanceAssignments: [current] },
          { today: TODAY }
        )
      ).toBe(current)
    })

    test.each([
      ['no Data Owner at all', []],
      ['a Data Owner with an end date', [owner({ to: '2027-03-31' })]],
      ['a Data Owner who starts later', [owner({ from: '2027-01-01' })]],
      ['a withdrawn Data Owner (BQ13)', [owner({ withdrawn: true })]],
      ['a Data Owner who has stopped', [owner({ to: '2026-06-30' })]]
    ])(
      'with %s, there’s no current Data Owner to change (NO_CURRENT_DATA_OWNER)',
      (_scenario, governanceAssignments) => {
        expect(
          dataOwnerToChange({ governanceAssignments }, { today: TODAY })
        ).toBeUndefined()
      }
    )

    test('the dates in order give no problem', () => {
      expect(
        dataOwnerChangeDateProblems(owner(), {
          endDate: day('2027-03-31'),
          startDate: day('2027-04-01')
        })
      ).toEqual([])
    })

    test('an end date before the current owner started, and a new owner who starts on or before it, each give DATE_ORDER', () => {
      expect(
        dataOwnerChangeDateProblems(owner({ from: '2026-06-01' }), {
          endDate: day('2026-05-31'),
          startDate: day('2026-05-31')
        }).map(({ member }) => member)
      ).toEqual([
        'currentDataOwnerEffectiveToDate',
        'newDataOwnerEffectiveFromDate'
      ])
    })

    function ownerChange(stored, { to = '2027-03-31', from = '2027-04-01' }) {
      const current = dataOwnerToChange(stored, { today: TODAY })
      return {
        ended: { ...current, effectiveToDate: day(to) },
        added: nextOwner({ from })
      }
    }

    test('a change of Data Owner on a draft can leave a gap', () => {
      const stored = dataAsset('DRAFT')

      expect(
        dataOwnerChangeProblem(
          stored,
          ownerChange(stored, { from: '2027-05-01' })
        )
      ).toBeNull()
    })

    test('on a deprecated data asset, the new Data Owner must start the day after the old one stops: DEPRECATED_DATA_OWNER_GAP', () => {
      const stored = dataAsset('DEPRECATED')

      expect(
        dataOwnerChangeProblem(
          stored,
          ownerChange(stored, { from: '2027-04-02' })
        )
      ).toBe('DEPRECATED_DATA_OWNER_GAP')
      expect(dataOwnerChangeProblem(stored, ownerChange(stored, {}))).toBeNull()
    })

    test('a new Data Owner who would overlap a Data Owner already planned gets DATA_OWNER_OVERLAP', () => {
      const stored = dataAsset('DRAFT', {
        governanceAssignments: [
          owner(),
          nextOwner({ from: '2027-06-01', withdrawn: true }),
          assignment(OTHER_STEWARD_ID, 'DATA_OWNER', { from: '2027-09-01' }),
          steward()
        ]
      })

      expect(dataOwnerChangeProblem(stored, ownerChange(stored, {}))).toBe(
        'DATA_OWNER_OVERLAP'
      )
    })

    test('a full list of assignments gets LIST_FULL', () => {
      const stored = dataAsset('DRAFT', {
        governanceAssignments: [
          owner(),
          ...many(199, (index) => steward({ withdrawn: true }, `${index}`))
        ]
      })

      expect(dataOwnerChangeProblem(stored, ownerChange(stored, {}))).toBe(
        'LIST_FULL'
      )
    })
  })

  describe('#governanceChangeEffect (rules, sections 4.1 and 4.2)', () => {
    const effectOf = (stored, governanceAssignments) =>
      governanceChangeEffect(
        stored,
        { ...stored, governanceAssignments },
        { today: TODAY }
      )

    test('a change on a draft is material and keeps it a draft', () => {
      expect(effectOf(dataAsset('DRAFT'), [owner()])).toEqual({
        material: true,
        returnedToDraft: false
      })
    })

    test('a change on a published data asset sends it back to Draft (Q28, Q41)', () => {
      expect(effectOf(dataAsset('PUBLISHED'), [owner()])).toEqual({
        material: true,
        returnedToDraft: true
      })
    })

    test.each([
      [
        'ending its only Data Owner',
        [owner({ to: '2027-03-31' }), steward()],
        ['DEPRECATED_NEEDS_DATA_OWNER']
      ],
      [
        'withdrawing its only Data Owner',
        [owner({ withdrawn: true }), steward()],
        ['DEPRECATED_NEEDS_DATA_OWNER']
      ],
      [
        'ending its only Data Steward next month',
        [owner(), steward({ to: '2027-01-02' })],
        ['DEPRECATED_NEEDS_DATA_STEWARD']
      ],
      [
        'leaving a gap between Data Owners',
        [
          owner({ to: '2027-03-31' }),
          nextOwner({ from: '2027-04-10' }),
          steward()
        ],
        ['DEPRECATED_DATA_OWNER_GAP']
      ],
      [
        'adding a second Data Owner for the same days',
        [owner(), nextOwner({ from: '2027-04-10' }), steward()],
        ['DATA_OWNER_OVERLAP']
      ]
    ])(
      'Q42: on a deprecated data asset, %s is refused',
      (_scenario, governanceAssignments, refusals) => {
        expect(
          effectOf(dataAsset('DEPRECATED'), governanceAssignments)
        ).toEqual({ governanceRefusals: refusals })
      }
    )

    test('on a deprecated data asset, a change that keeps every day covered is allowed, and it stays deprecated', () => {
      expect(
        effectOf(dataAsset('DEPRECATED'), [
          owner(),
          steward({ to: '2027-01-02' }),
          steward({}, OTHER_STEWARD_ID)
        ])
      ).toEqual({ material: true, returnedToDraft: false })
    })
  })

  describe('the change history (data model, section 3.11)', () => {
    test('an assignment added is held by its ID, the person’s internal ID, its role and dates', () => {
      const added = steward({ id: 'f-4', to: '2027-03-31' })

      expect(assignmentHistoryChanges('ADDED', added)).toEqual({
        attributeChanges: [],
        itemChanges: [
          {
            memberName: 'governanceAssignments',
            changeKindCode: 'ADDED',
            itemId: 'f-4',
            personId: STEWARD_ID,
            governanceRoleCode: 'DATA_STEWARD',
            effectiveFromDate: day('2026-01-01'),
            effectiveToDate: day('2027-03-31')
          }
        ]
      })
    })

    test('an assignment ended records its new end date, with its old one', () => {
      const stored = steward({ id: 'f-5' })
      const changes = { set: { effectiveToDate: day('2027-03-31') } }

      expect(
        assignmentHistoryChanges('CHANGED', stored, { changes }).itemChanges
      ).toEqual([
        expect.objectContaining({
          changeKindCode: 'CHANGED',
          itemId: 'f-5',
          effectiveToDate: day('2027-03-31'),
          attributeChanges: [
            {
              attributeName: 'effectiveToDate',
              previousValue: null,
              newValue: day('2027-03-31')
            }
          ]
        })
      ])
    })

    test('a custodianship withdrawn is held by its ID, the organisation’s internal ID and its dates', () => {
      const stored = custodian(ORGANISATION_ID, { id: 'f-6' })
      const changes = { set: { withdrawnFlag: true } }

      expect(custodianHistoryChanges('WITHDRAWN', stored, { changes })).toEqual(
        {
          attributeChanges: [],
          itemChanges: [
            {
              memberName: 'custodians',
              changeKindCode: 'WITHDRAWN',
              itemId: 'f-6',
              organisationId: ORGANISATION_ID,
              effectiveFromDate: day('2026-01-01'),
              attributeChanges: [
                {
                  attributeName: 'withdrawnFlag',
                  previousValue: null,
                  newValue: true
                }
              ]
            }
          ]
        }
      )
      expect(
        custodianHistoryChanges(
          'ADDED',
          custodian(ORGANISATION_ID, { id: 'f-7', to: '2027-01-01' })
        ).itemChanges[0].effectiveToDate
      ).toEqual(day('2027-01-01'))
    })
  })
})
