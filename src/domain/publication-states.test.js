import {
  isAllowedStateChange,
  isFirstPublication,
  mayRecordDeletionDate,
  publicationActions,
  publicationReadiness,
  stateAfter,
  stateChangeRefusal
} from '#/domain/publication-states.js'

const { publish, deprecate, retire } = publicationActions

const day = (text) => new Date(`${text}T00:00:00.000Z`)
const TODAY = day('2026-12-02')
const OWNER_ID = '00000000-0000-4000-8000-0000000000c1'
const STEWARD_ID = '00000000-0000-4000-8000-0000000000c2'

// A made-up draft that passes every publication check
function readyDraft(fields = {}) {
  return {
    publicationStateCode: 'DRAFT',
    accessRightsDescription: 'Example access rights',
    provenanceDescription: 'Example provenance',
    creatorPersonId: OWNER_ID,
    creationDate: day('2026-01-05'),
    modificationDate: day('2026-10-30'),
    validFromDate: day('2026-01-05'),
    metadataDate: day('2026-11-01'),
    dataAssetTypeCode: 'TRANSACTIONAL_DATA',
    domainCode: 'ANIMAL',
    lifecycleStateCode: 'ACTIVE',
    updateFrequencyCode: 'DAILY',
    categoryCodes: ['MOVEMENT'],
    keywordIds: ['00000000-0000-4000-8000-000000000301'],
    jurisdictionCodes: ['GB-ENG'],
    governanceAssignments: [
      {
        id: 'owner',
        personId: OWNER_ID,
        governanceRoleCode: 'DATA_OWNER',
        effectiveFromDate: day('2026-01-01')
      },
      {
        id: 'steward',
        personId: STEWARD_ID,
        governanceRoleCode: 'DATA_STEWARD',
        effectiveFromDate: day('2026-01-01')
      }
    ],
    custodians: [
      {
        id: 'custodian',
        organisationId: '00000000-0000-4000-8000-0000000000c3',
        effectiveFromDate: day('2026-01-01')
      }
    ],
    distributions: [
      {
        id: '00000000-0000-4000-8000-000000000601',
        name: 'Example movements API',
        distributionTypeCode: 'API',
        accessMethodCode: 'REST_API',
        authenticationMethodCode: 'OAUTH2',
        distributionFormatCode: 'JSON',
        licenceCode: 'OGL',
        accessReference: 'https://api.example.gov.uk/movements'
      }
    ],
    informationAssetId: '00000000-0000-4000-8000-000000000401',
    ...fields
  }
}

describe('#publication states (S11)', () => {
  describe('the allowed state changes', () => {
    test.each([
      [publish, 'DRAFT', 'PUBLISHED'],
      [deprecate, 'PUBLISHED', 'DEPRECATED'],
      [retire, 'DRAFT', 'RETIRED'],
      [retire, 'PUBLISHED', 'RETIRED'],
      [retire, 'DEPRECATED', 'RETIRED']
    ])('%s takes a data asset from %s to %s', (action, from, to) => {
      expect(isAllowedStateChange(action, from)).toBe(true)
      expect(stateChangeRefusal(action, from)).toBeNull()
      expect(stateAfter(action)).toBe(to)
    })

    test('a draft that was never published can be retired, with no checks (Q22)', () => {
      expect(isAllowedStateChange(retire, 'DRAFT')).toBe(true)
    })
  })

  describe('the refused state changes (409 INVALID_STATE_CHANGE)', () => {
    test.each([
      [publish, 'PUBLISHED', 'Only a draft can be published'],
      [
        publish,
        'DEPRECATED',
        'A deprecated or retired data asset cannot be published again'
      ],
      [
        publish,
        'RETIRED',
        'A deprecated or retired data asset cannot be published again'
      ],
      [deprecate, 'DRAFT', 'Only a published data asset can be deprecated'],
      [
        deprecate,
        'DEPRECATED',
        'Only a published data asset can be deprecated'
      ],
      [deprecate, 'RETIRED', 'Only a published data asset can be deprecated'],
      [retire, 'RETIRED', 'A retired data asset cannot be retired again']
    ])('%s refuses a data asset in %s: "%s"', (action, from, refusal) => {
      expect(isAllowedStateChange(action, from)).toBe(false)
      expect(stateChangeRefusal(action, from)).toBe(refusal)
    })

    test.each([publish, deprecate, retire])(
      '%s has no behaviour for a state an administrator added (BQ12)',
      (action) => {
        expect(isAllowedStateChange(action, 'UNDER_REVIEW')).toBe(false)
        expect(stateChangeRefusal(action, 'UNDER_REVIEW')).toEqual(
          expect.any(String)
        )
      }
    )

    test('an action that does not exist is a coding mistake', () => {
      expect(() => isAllowedStateChange('approve', 'DRAFT')).toThrow(
        "approve isn't a publication action"
      )
    })
  })

  describe('the Acceptance Date (S26, Q29)', () => {
    test('a data asset with no Acceptance Date has never been published', () => {
      expect(isFirstPublication({ publicationStateCode: 'DRAFT' })).toBe(true)
    })

    test('a draft with an Acceptance Date was published before, so publishing again keeps it', () => {
      expect(
        isFirstPublication({
          publicationStateCode: 'DRAFT',
          acceptanceDate: new Date('2026-02-01T00:00:00.000Z')
        })
      ).toBe(false)
    })
  })

  describe('the Deletion Date (S06)', () => {
    test.each([
      ['PUBLISHED', true],
      ['DEPRECATED', true],
      ['DRAFT', false],
      ['RETIRED', false]
    ])('retiring a %s data asset may record it: %s', (state, allowed) => {
      expect(mayRecordDeletionDate(state)).toBe(allowed)
    })
  })

  describe('what stands between a draft and publishing it (S26)', () => {
    test('a complete draft with a Data Custodian has nothing outstanding', () => {
      expect(publicationReadiness(readyDraft(), { today: TODAY })).toEqual({
        outstanding: [],
        recommendations: []
      })
    })

    test('a missing Data Custodian is a recommendation, not a blocker', () => {
      const { outstanding, recommendations } = publicationReadiness(
        readyDraft({ custodians: [] }),
        { today: TODAY }
      )

      expect(outstanding).toEqual([])
      expect(recommendations).toEqual([
        {
          code: 'DATA_CUSTODIAN_RECOMMENDED',
          message: 'A Data Custodian is recommended',
          member: 'custodians'
        }
      ])
    })

    test('a first publication before the Creation Date is a date conflict (A10)', () => {
      const { outstanding } = publicationReadiness(
        readyDraft({
          creationDate: day('2026-12-03'),
          modificationDate: day('2026-12-03'),
          validFromDate: day('2026-12-03')
        }),
        { today: TODAY }
      )

      expect(outstanding).toEqual([
        {
          code: 'DATES_CONFLICT',
          message: 'Acceptance Date cannot be before Creation Date',
          member: 'acceptanceDate'
        }
      ])
    })

    test('publishing again keeps the first Acceptance Date, so today is not checked against the Creation Date', () => {
      const { outstanding } = publicationReadiness(
        readyDraft({
          acceptanceDate: day('2026-12-05'),
          creationDate: day('2026-12-03'),
          modificationDate: day('2026-12-03'),
          validFromDate: day('2026-12-03')
        }),
        { today: TODAY }
      )

      expect(outstanding).toEqual([])
    })

    test('every outstanding check is given at once', () => {
      const { outstanding } = publicationReadiness(
        { publicationStateCode: 'DRAFT', metadataDate: day('2026-11-01') },
        { today: TODAY }
      )

      expect(outstanding.map(({ code }) => code)).toEqual([
        ...Array(10).fill('ATTRIBUTE_OUTSTANDING'),
        'CATEGORY_REQUIRED',
        'KEYWORD_REQUIRED',
        'JURISDICTION_REQUIRED',
        'DATA_OWNER_REQUIRED',
        'DATA_STEWARD_REQUIRED',
        'DISTRIBUTION_REQUIRED',
        'INFORMATION_ASSET_REQUIRED'
      ])
    })
  })
})
