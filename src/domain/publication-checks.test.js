import {
  datesOutOfOrder,
  isAddressWithScheme,
  newPublicationProblems,
  publicationChecks,
  publicationRecommendations
} from '#/domain/publication-checks.js'

const day = (text) => new Date(`${text}T00:00:00.000Z`)
const TODAY = day('2026-12-02')
const OWNER_ID = '00000000-0000-4000-8000-0000000000b1'
const STEWARD_ID = '00000000-0000-4000-8000-0000000000b2'
const DISTRIBUTION_ID = '00000000-0000-4000-8000-000000000601'

function assignment(personId, governanceRoleCode, period = {}) {
  return {
    id: `${personId}-${governanceRoleCode}`,
    personId,
    governanceRoleCode,
    effectiveFromDate: day(period.from ?? '2026-01-01'),
    ...(period.to && { effectiveToDate: day(period.to) }),
    ...(period.withdrawn && { withdrawnFlag: true })
  }
}

function distribution(fields = {}) {
  return {
    id: DISTRIBUTION_ID,
    name: 'Example movements API',
    distributionTypeCode: 'API',
    accessMethodCode: 'REST_API',
    authenticationMethodCode: 'OAUTH2',
    distributionFormatCode: 'JSON',
    licenceCode: 'OGL',
    accessReference: 'https://api.example.gov.uk/movements',
    ...fields
  }
}

// A made-up data asset that passes every check
function complete(fields = {}) {
  return {
    identifier: 'DA11111',
    titleName: 'Example Animal Movements',
    description: 'Made-up movements',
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
      assignment(OWNER_ID, 'DATA_OWNER'),
      assignment(STEWARD_ID, 'DATA_STEWARD')
    ],
    distributions: [distribution()],
    informationAssetId: '00000000-0000-4000-8000-000000000401',
    ...fields
  }
}

function without(...fields) {
  const dataAsset = complete()
  for (const field of fields) {
    delete dataAsset[field]
  }
  return dataAsset
}

function codesAndMembers(problems) {
  return problems.map(({ code, member }) => [code, member])
}

describe('#publication checks (S26)', () => {
  test('a complete data asset has no outstanding checks', () => {
    expect(publicationChecks(complete(), { today: TODAY })).toEqual([])
  })

  test('check 1: reports every "publish" attribute that is outstanding, by its member, in the story’s words', () => {
    const problems = publicationChecks(
      without(
        'accessRightsDescription',
        'provenanceDescription',
        'creatorPersonId',
        'creationDate',
        'modificationDate',
        'validFromDate',
        'metadataDate',
        'dataAssetTypeCode',
        'domainCode',
        'lifecycleStateCode',
        'updateFrequencyCode'
      ),
      { today: TODAY }
    )

    expect(problems).toEqual(
      [
        ['accessRightsDescription', 'Access Rights Description'],
        ['provenanceDescription', 'Provenance Description'],
        ['creator', 'Creator'],
        ['creationDate', 'Creation Date'],
        ['modificationDate', 'Modification Date'],
        ['validFromDate', 'Valid From Date'],
        ['metadataDate', 'Metadata Date'],
        ['dataAssetType', 'Data Asset Type'],
        ['domain', 'Domain'],
        ['lifecycleState', 'Lifecycle State'],
        ['updateFrequency', 'Update Frequency']
      ].map(([member, name]) => ({
        code: 'ATTRIBUTE_OUTSTANDING',
        message: `${name} is outstanding`,
        member
      }))
    )
  })

  test.each([
    ['categoryCodes', 'CATEGORY_REQUIRED', 'categories', 'Category'],
    ['keywordIds', 'KEYWORD_REQUIRED', 'keywords', 'Keyword'],
    [
      'jurisdictionCodes',
      'JURISDICTION_REQUIRED',
      'jurisdictions',
      'Jurisdiction'
    ]
  ])(
    'checks 2 to 4: no %s, or an empty list, gives %s',
    (field, code, member, name) => {
      const expected = [
        { code, message: `At least one ${name} is required`, member }
      ]

      expect(publicationChecks(without(field), { today: TODAY })).toEqual(
        expected
      )
      expect(
        publicationChecks(complete({ [field]: [] }), { today: TODAY })
      ).toEqual(expected)
    }
  )

  describe('checks 5 and 6: governance today', () => {
    test.each([
      ['no Data Owner', [assignment(STEWARD_ID, 'DATA_STEWARD')]],
      [
        '2 current Data Owners',
        [
          assignment(OWNER_ID, 'DATA_OWNER'),
          assignment(STEWARD_ID, 'DATA_OWNER'),
          assignment(STEWARD_ID, 'DATA_STEWARD')
        ]
      ],
      [
        'only an ended Data Owner',
        [
          assignment(OWNER_ID, 'DATA_OWNER', { to: '2026-12-01' }),
          assignment(STEWARD_ID, 'DATA_STEWARD')
        ]
      ],
      [
        'only a withdrawn Data Owner (BQ13)',
        [
          assignment(OWNER_ID, 'DATA_OWNER', { withdrawn: true }),
          assignment(STEWARD_ID, 'DATA_STEWARD')
        ]
      ]
    ])('%s gives DATA_OWNER_REQUIRED', (_scenario, governanceAssignments) => {
      expect(
        publicationChecks(complete({ governanceAssignments }), {
          today: TODAY
        })
      ).toEqual([
        {
          code: 'DATA_OWNER_REQUIRED',
          message: 'Exactly one current Data Owner is required',
          member: 'governanceAssignments'
        }
      ])
    })

    test('a Data Owner who starts tomorrow isn’t current today', () => {
      const problems = publicationChecks(
        complete({
          governanceAssignments: [
            assignment(OWNER_ID, 'DATA_OWNER', { from: '2026-12-03' }),
            assignment(STEWARD_ID, 'DATA_STEWARD')
          ]
        }),
        { today: TODAY }
      )

      expect(codesAndMembers(problems)).toEqual([
        ['DATA_OWNER_REQUIRED', 'governanceAssignments']
      ])
    })

    test('no current Data Steward gives DATA_STEWARD_REQUIRED', () => {
      const problems = publicationChecks(
        complete({
          governanceAssignments: [assignment(OWNER_ID, 'DATA_OWNER')]
        }),
        { today: TODAY }
      )

      expect(problems).toEqual([
        {
          code: 'DATA_STEWARD_REQUIRED',
          message: 'At least one current Data Steward is required',
          member: 'governanceAssignments'
        }
      ])
    })

    test('no assignments at all gives both', () => {
      expect(
        codesAndMembers(
          publicationChecks(without('governanceAssignments'), { today: TODAY })
        )
      ).toEqual([
        ['DATA_OWNER_REQUIRED', 'governanceAssignments'],
        ['DATA_STEWARD_REQUIRED', 'governanceAssignments']
      ])
    })
  })

  describe('check 7: dates in order', () => {
    test('reports each pair out of order, by its later date, in S06’s words', () => {
      const problems = publicationChecks(
        complete({
          creationDate: day('2026-02-01'),
          modificationDate: day('2026-01-31'),
          acceptanceDate: day('2026-01-31'),
          validFromDate: day('2026-03-01'),
          validToDate: day('2026-02-28'),
          coverageStartDate: day('2025-06-01'),
          coverageEndDate: day('2025-05-31'),
          lastReviewedDate: day('2026-06-01'),
          nextReviewDate: day('2026-05-31')
        }),
        { today: TODAY }
      )

      expect(problems).toEqual(
        [
          [
            'modificationDate',
            'Modification Date cannot be before Creation Date'
          ],
          ['acceptanceDate', 'Acceptance Date cannot be before Creation Date'],
          ['validToDate', 'Valid To Date cannot be before Valid From Date'],
          [
            'coverageEndDate',
            'Coverage End Date cannot be before Coverage Start Date'
          ],
          [
            'nextReviewDate',
            'Next Review Date cannot be before Last Reviewed Date'
          ]
        ].map(([member, message]) => ({
          code: 'DATES_CONFLICT',
          message,
          member
        }))
      )
    })

    test('the same day is in order', () => {
      expect(
        publicationChecks(complete({ modificationDate: day('2026-01-05') }), {
          today: TODAY
        })
      ).toEqual([])
    })

    test('A10: on a first publication, today becomes the Acceptance Date, so a Creation Date after today conflicts', () => {
      const tomorrow = complete({
        creationDate: day('2026-12-03'),
        modificationDate: day('2026-12-03'),
        validFromDate: day('2026-12-03')
      })

      expect(publicationChecks(tomorrow, { today: TODAY })).toEqual([])
      expect(
        publicationChecks(tomorrow, { today: TODAY, firstPublication: true })
      ).toEqual([
        {
          code: 'DATES_CONFLICT',
          message: 'Acceptance Date cannot be before Creation Date',
          member: 'acceptanceDate'
        }
      ])
    })
  })

  describe('checks 8 to 12: distributions', () => {
    test('no distribution gives DISTRIBUTION_REQUIRED', () => {
      expect(
        publicationChecks(complete({ distributions: [] }), { today: TODAY })
      ).toEqual([
        {
          code: 'DISTRIBUTION_REQUIRED',
          message: 'At least one Distribution is required',
          member: 'distributions'
        }
      ])
    })

    test('a distribution with only its name gives every check, by its member', () => {
      const problems = publicationChecks(
        complete({
          distributions: [{ id: DISTRIBUTION_ID, name: 'Example file' }]
        }),
        { today: TODAY }
      )
      const member = (name) => `distributions/${DISTRIBUTION_ID}/${name}`

      expect(problems).toEqual([
        {
          code: 'DISTRIBUTION_ATTRIBUTE_OUTSTANDING',
          message:
            'Distribution "Example file": Distribution Type is outstanding',
          member: member('distributionType')
        },
        {
          code: 'DISTRIBUTION_ATTRIBUTE_OUTSTANDING',
          message: 'Distribution "Example file": Access Method is outstanding',
          member: member('accessMethod')
        },
        {
          code: 'DISTRIBUTION_ATTRIBUTE_OUTSTANDING',
          message:
            'Distribution "Example file": Authentication Method is outstanding',
          member: member('authenticationMethod')
        },
        {
          code: 'DISTRIBUTION_FORMAT_REQUIRED',
          message: 'Distribution "Example file" needs a Format',
          member: member('distributionFormat')
        },
        {
          code: 'DISTRIBUTION_LICENCE_REQUIRED',
          message: 'Distribution "Example file" needs a Licence',
          member: member('licence')
        }
      ])
    })

    test('check 12: an address with a scheme that isn’t allowed gives DISTRIBUTION_REFERENCE_INVALID', () => {
      const problems = publicationChecks(
        complete({
          distributions: [
            distribution({
              accessReference: 'javascript:alert(1)',
              downloadReference: 'ftp://files.example.gov.uk/data.csv',
              brokerReference: 'amqps://broker.example.gov.uk'
            })
          ]
        }),
        { today: TODAY }
      )

      expect(codesAndMembers(problems)).toEqual([
        [
          'DISTRIBUTION_REFERENCE_INVALID',
          `distributions/${DISTRIBUTION_ID}/accessReference`
        ],
        [
          'DISTRIBUTION_REFERENCE_INVALID',
          `distributions/${DISTRIBUTION_ID}/downloadReference`
        ]
      ])
      expect(problems[0].message).toBe(
        'Distribution "Example movements API": Access Reference is not a valid URI'
      )
    })
  })

  test('check 13: no information asset gives INFORMATION_ASSET_REQUIRED', () => {
    expect(
      publicationChecks(without('informationAssetId'), { today: TODAY })
    ).toEqual([
      {
        code: 'INFORMATION_ASSET_REQUIRED',
        message: 'Security Classification and Retention Period are required',
        member: 'informationAsset'
      }
    ])
  })

  test('reports every outstanding check at once, for a new draft', () => {
    const draft = {
      identifier: 'DA11111',
      titleName: 'Example',
      description: 'Example',
      metadataDate: TODAY,
      governanceAssignments: [assignment(STEWARD_ID, 'DATA_STEWARD')]
    }

    expect(publicationChecks(draft, { today: TODAY })).toHaveLength(
      // 10 attributes, 3 lists, the Data Owner, distributions and the
      // information asset
      16
    )
  })
})

describe('#publicationRecommendations', () => {
  test('recommends a Data Custodian when there is no current one', () => {
    expect(
      publicationRecommendations(
        complete({
          custodians: [
            {
              organisationId: OWNER_ID,
              effectiveFromDate: day('2026-01-01'),
              effectiveToDate: day('2026-06-30')
            }
          ]
        }),
        { today: TODAY }
      )
    ).toEqual([
      {
        code: 'DATA_CUSTODIAN_RECOMMENDED',
        message: 'A Data Custodian is recommended',
        member: 'custodians'
      }
    ])
    expect(
      publicationRecommendations(complete(), { today: TODAY })
    ).toHaveLength(1)
  })

  test('recommends nothing with a current Data Custodian', () => {
    expect(
      publicationRecommendations(
        complete({
          custodians: [
            { organisationId: OWNER_ID, effectiveFromDate: day('2026-01-01') }
          ]
        }),
        { today: TODAY }
      )
    ).toEqual([])
  })
})

describe('#newPublicationProblems (rules, section 4.2)', () => {
  test('gives the checks the change newly fails', () => {
    const before = complete()
    const after = { ...before, keywordIds: [], domainCode: undefined }

    expect(
      codesAndMembers(newPublicationProblems(before, after, { today: TODAY }))
    ).toEqual([
      ['ATTRIBUTE_OUTSTANDING', 'domain'],
      ['KEYWORD_REQUIRED', 'keywords']
    ])
  })

  test('ignores checks that already failed before the change', () => {
    const before = without('informationAssetId')
    const after = { ...before, titleName: 'Example renamed' }

    expect(newPublicationProblems(before, after, { today: TODAY })).toEqual([])
  })

  test('a change that fixes a check reports nothing', () => {
    const before = without('domainCode')

    expect(
      newPublicationProblems(before, complete(), { today: TODAY })
    ).toEqual([])
  })

  describe('BQ26: governance on every day from today on', () => {
    test('a change that leaves no Data Steward from next month fails the Data Steward check, though today has one', () => {
      const before = complete()
      const after = {
        ...before,
        governanceAssignments: [
          assignment(OWNER_ID, 'DATA_OWNER'),
          assignment(STEWARD_ID, 'DATA_STEWARD', { to: '2027-01-15' })
        ]
      }

      expect(
        codesAndMembers(newPublicationProblems(before, after, { today: TODAY }))
      ).toEqual([['DATA_STEWARD_REQUIRED', 'governanceAssignments']])
    })

    test('a change that leaves a gap between Data Owners fails the Data Owner check once', () => {
      const before = complete()
      const after = {
        ...before,
        governanceAssignments: [
          assignment(OWNER_ID, 'DATA_OWNER', { to: '2027-03-31' }),
          assignment(STEWARD_ID, 'DATA_OWNER', { from: '2027-04-05' }),
          assignment(STEWARD_ID, 'DATA_STEWARD')
        ]
      }

      expect(
        codesAndMembers(newPublicationProblems(before, after, { today: TODAY }))
      ).toEqual([['DATA_OWNER_REQUIRED', 'governanceAssignments']])
    })

    test('a change to its details keeps a governance problem it already had, and reports nothing', () => {
      const before = {
        ...complete(),
        governanceAssignments: [
          assignment(OWNER_ID, 'DATA_OWNER'),
          assignment(STEWARD_ID, 'DATA_STEWARD', { to: '2027-01-15' })
        ]
      }
      const after = { ...before, titleName: 'Example renamed' }

      expect(newPublicationProblems(before, after, { today: TODAY })).toEqual(
        []
      )
    })
  })
})

describe('#datesOutOfOrder', () => {
  test('a pair with a date missing is never out of order', () => {
    expect(datesOutOfOrder({ modificationDate: day('2026-01-01') })).toEqual([])
  })
})

describe('#isAddressWithScheme (BQ24)', () => {
  test.each([
    ['https://www.example.gov.uk/page', ['https'], true],
    ['https://www.example.gov.uk:8443/a?b=c#d', ['https'], true],
    ['http://www.example.gov.uk', ['https'], false],
    ['amqps://broker.example.gov.uk', ['https', 'amqps'], true],
    ['javascript:alert(1)', ['https', 'javascript'], false],
    ['https://user@www.example.gov.uk', ['https'], false],
    ['https://www.example.gov.uk/a b', ['https'], false],
    ['https://www.example.gov.uk/%zz', ['https'], false],
    ['://www.example.gov.uk', ['https'], false],
    [42, ['https'], false]
  ])('%j with %j is %s', (address, schemes, expected) => {
    expect(isAddressWithScheme(address, schemes)).toBe(expected)
  })
})
