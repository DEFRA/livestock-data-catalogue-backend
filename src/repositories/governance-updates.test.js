import {
  newGovernanceItemId,
  toStoredAssignment,
  toStoredCustodian
} from '#/repositories/governance-updates.js'

const day = (text) => new Date(`${text}T00:00:00.000Z`)
const ID = '00000000-0000-4000-8000-000000000701'
const PERSON_ID = '00000000-0000-4000-8000-000000000201'
const ORGANISATION_ID = '00000000-0000-4000-8000-000000000001'

describe('#governance updates: stored items', () => {
  test('an assignment is stored with BSON UUIDs and its own values only', () => {
    const stored = toStoredAssignment({
      id: ID,
      personId: PERSON_ID,
      governanceRoleCode: 'DATA_STEWARD',
      effectiveFromDate: day('2027-01-01'),
      effectiveToDate: day('2027-03-31'),
      withdrawnFlag: true
    })

    expect(stored._id.toHexString()).toBe(ID)
    expect(stored.personId.toHexString()).toBe(PERSON_ID)
    expect(stored).toMatchObject({
      governanceRoleCode: 'DATA_STEWARD',
      effectiveFromDate: day('2027-01-01'),
      effectiveToDate: day('2027-03-31'),
      withdrawnFlag: true
    })
  })

  test('a custodianship that isn’t withdrawn holds no flag, and no end date when it has none', () => {
    const stored = toStoredCustodian({
      id: ID,
      organisationId: ORGANISATION_ID,
      effectiveFromDate: day('2027-01-01'),
      withdrawnFlag: false
    })

    expect(Object.keys(stored)).toEqual([
      '_id',
      'organisationId',
      'effectiveFromDate'
    ])
    expect(stored.organisationId.toHexString()).toBe(ORGANISATION_ID)
  })

  test.each([
    ['a start that isn’t a date', { effectiveFromDate: '2027-01-01' }],
    ['a start that isn’t a real date', { effectiveFromDate: new Date('x') }],
    [
      'an end that isn’t a date',
      { effectiveFromDate: day('2027-01-01'), effectiveToDate: '2027-03-31' }
    ],
    [
      'a withdrawal that isn’t a flag',
      { effectiveFromDate: day('2027-01-01'), withdrawnFlag: 'true' }
    ]
  ])('refuses %s', (_scenario, period) => {
    expect(() =>
      toStoredCustodian({ id: ID, organisationId: ORGANISATION_ID, ...period })
    ).toThrow(TypeError)
  })

  test('refuses a role that isn’t a code, and an ID that isn’t an internal ID', () => {
    const assignment = {
      id: ID,
      personId: PERSON_ID,
      governanceRoleCode: 'DATA_OWNER',
      effectiveFromDate: day('2027-01-01')
    }

    expect(() =>
      toStoredAssignment({ ...assignment, governanceRoleCode: { $ne: 1 } })
    ).toThrow(TypeError)
    expect(() =>
      toStoredAssignment({ ...assignment, personId: 'APHA' })
    ).toThrow(TypeError)
  })

  test('a new item’s internal ID is a lower-case UUID', () => {
    expect(newGovernanceItemId()).toMatch(
      /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/
    )
  })
})
