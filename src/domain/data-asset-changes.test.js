import {
  CHANGEABLE_MEMBERS,
  auditedChange,
  changeHistoryEntries,
  changedDataAsset,
  changesSearchWords,
  changesToDataAsset,
  dateOrderProblems,
  historyChanges,
  isMaterialDataAssetChange,
  publicationStateEffect,
  returnToDraftChanges
} from '#/domain/data-asset-changes.js'

const day = (text) => new Date(`${text}T00:00:00.000Z`)
const TODAY = day('2026-12-02')
const OWNER_ID = '00000000-0000-4000-8000-0000000000b1'
const STEWARD_ID = '00000000-0000-4000-8000-0000000000b2'
const CATTLE_ID = '00000000-0000-4000-8000-000000000301'
const SHEEP_ID = '00000000-0000-4000-8000-000000000302'
const GOATS_ID = '00000000-0000-4000-8000-000000000303'
const NO_NAMES = new Map()

function assignment(personId, governanceRoleCode) {
  return {
    id: `${personId}-${governanceRoleCode}`,
    personId,
    governanceRoleCode,
    effectiveFromDate: day('2026-01-01')
  }
}

// A made-up data asset that passes every publication check
function stored(fields = {}) {
  return {
    id: '00000000-0000-4000-8000-0000000000d1',
    identifier: 'DA11111',
    titleName: 'Example Animal Movements',
    description: 'Made-up movements',
    organisationId: '00000000-0000-4000-8000-000000000001',
    publicationStateCode: 'PUBLISHED',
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
    reviewFrequencyMonthQuantity: 12,
    categoryCodes: ['MOVEMENT', 'BOVINE'],
    keywordIds: [CATTLE_ID, SHEEP_ID],
    jurisdictionCodes: ['GB-ENG'],
    governanceAssignments: [
      assignment(OWNER_ID, 'DATA_OWNER'),
      assignment(STEWARD_ID, 'DATA_STEWARD')
    ],
    distributions: [
      {
        id: '00000000-0000-4000-8000-000000000601',
        name: 'Example API',
        distributionTypeCode: 'API',
        accessMethodCode: 'REST_API',
        authenticationMethodCode: 'OAUTH2',
        distributionFormatCode: 'JSON',
        licenceCode: 'OGL'
      }
    ],
    informationAssetId: '00000000-0000-4000-8000-000000000401',
    ...fields
  }
}

describe('#changesToDataAsset', () => {
  test('sets each member the request gives a new value', () => {
    expect(
      changesToDataAsset(stored(), {
        titleName: 'Example renamed',
        domainCode: 'HOLDING',
        modificationDate: day('2026-11-30')
      })
    ).toEqual({
      set: {
        titleName: 'Example renamed',
        domainCode: 'HOLDING',
        modificationDate: day('2026-11-30')
      },
      unset: []
    })
  })

  test('null, or an empty list, removes an optional value', () => {
    expect(
      changesToDataAsset(stored(), {
        accessRightsDescription: null,
        categoryCodes: [],
        validToDate: null
      })
    ).toEqual({ set: {}, unset: ['accessRightsDescription', 'categoryCodes'] })
  })

  test('D40: the values it already has change nothing, with dates by their day and lists in any order', () => {
    expect(
      changesToDataAsset(stored(), {
        titleName: 'Example Animal Movements',
        creationDate: day('2026-01-05'),
        categoryCodes: ['BOVINE', 'MOVEMENT'],
        keywordIds: [SHEEP_ID, CATTLE_ID, SHEEP_ID],
        deliveryGroupId: null
      })
    ).toEqual({ set: {}, unset: [] })
  })

  test('a name that differs only in case is a change: a rename', () => {
    expect(
      changesToDataAsset(stored(), { titleName: 'EXAMPLE ANIMAL MOVEMENTS' })
        .set
    ).toEqual({ titleName: 'EXAMPLE ANIMAL MOVEMENTS' })
  })

  test('S13, S14, S15: a repeated code or keyword is saved once', () => {
    expect(
      changesToDataAsset(stored(), {
        categoryCodes: ['MOVEMENT', 'OVINE', 'MOVEMENT'],
        keywordIds: [GOATS_ID, GOATS_ID]
      }).set
    ).toEqual({
      categoryCodes: ['MOVEMENT', 'OVINE'],
      keywordIds: [GOATS_ID]
    })
  })

  test('a list of the same size with other items is a change', () => {
    expect(
      changesToDataAsset(stored(), { keywordIds: [CATTLE_ID, GOATS_ID] }).set
    ).toEqual({ keywordIds: [CATTLE_ID, GOATS_ID] })
  })

  test.each([['titleName'], ['description']])(
    'refuses to remove %s, which is needed to save: the route never asks',
    (field) => {
      expect(() => changesToDataAsset(stored(), { [field]: null })).toThrow(
        TypeError
      )
    }
  )

  test.each([['publicationStateCode'], ['organisationId'], ['metadataDate']])(
    'refuses %s, which a change never sets',
    (field) => {
      expect(() => changesToDataAsset(stored(), { [field]: 'X' })).toThrow(
        `${field} isn't a member a change can set`
      )
    }
  )
})

test('#changedDataAsset gives the data asset after a change, without changing the stored one', () => {
  const before = stored()

  const after = changedDataAsset(before, {
    set: { domainCode: 'HOLDING' },
    unset: ['validFromDate']
  })

  expect(after.domainCode).toBe('HOLDING')
  expect(after).not.toHaveProperty('validFromDate')
  expect(before.domainCode).toBe('ANIMAL')
  expect(before.validFromDate).toEqual(day('2026-01-05'))
})

describe('#changesSearchWords', () => {
  test.each([
    [{ set: { titleName: 'X' }, unset: [] }, true],
    [{ set: { description: 'X' }, unset: [] }, true],
    [{ set: {}, unset: ['keywordIds'] }, true],
    [{ set: { domainCode: 'X' }, unset: ['validToDate'] }, false]
  ])('%j: %s', (changes, expected) => {
    expect(changesSearchWords(changes)).toBe(expected)
  })
})

describe('#dateOrderProblems (S06: Dates must be logically coherent)', () => {
  test.each([
    [
      { modificationDate: day('2026-01-04') },
      'modificationDate',
      'Modification Date cannot be before Creation Date'
    ],
    [
      { validToDate: day('2026-01-04') },
      'validToDate',
      'Valid To Date cannot be before Valid From Date'
    ],
    [
      {
        coverageStartDate: day('2025-06-01'),
        coverageEndDate: day('2025-05-31')
      },
      'coverageEndDate',
      'Coverage End Date cannot be before Coverage Start Date'
    ],
    [
      {
        lastReviewedDate: day('2026-06-01'),
        nextReviewDate: day('2026-05-31')
      },
      'nextReviewDate',
      'Next Review Date cannot be before Last Reviewed Date'
    ]
  ])(
    'using the new values with the stored ones: %j',
    (set, expectedMember, message) => {
      expect(dateOrderProblems(stored(), { set, unset: [] })).toEqual([
        { member: expectedMember, message }
      ])
    }
  )

  test('points at the earlier date when only it was sent', () => {
    expect(
      dateOrderProblems(stored(), {
        set: { creationDate: day('2026-11-01') },
        unset: []
      })
    ).toEqual([
      {
        member: 'creationDate',
        message: 'Modification Date cannot be before Creation Date'
      }
    ])
  })

  test('the Acceptance Date, which only Publish sets, still can’t be before a new Creation Date', () => {
    expect(
      dateOrderProblems(stored({ acceptanceDate: day('2026-02-01') }), {
        set: { creationDate: day('2026-02-02') },
        unset: []
      })
    ).toEqual([
      {
        member: 'creationDate',
        message: 'Acceptance Date cannot be before Creation Date'
      }
    ])
  })

  test('ignores a pair the change doesn’t touch, and dates in order', () => {
    const outOfOrder = stored({
      coverageStartDate: day('2025-06-01'),
      coverageEndDate: day('2025-05-31')
    })

    expect(
      dateOrderProblems(outOfOrder, {
        set: { modificationDate: day('2026-01-05') },
        unset: []
      })
    ).toEqual([])
  })
})

describe('#historyChanges (A9)', () => {
  test('records each material member changed, with its full old and new values', () => {
    const changes = {
      set: {
        description: 'Example new description',
        domainCode: 'HOLDING',
        creatorPersonId: STEWARD_ID,
        modificationDate: day('2026-11-30')
      },
      unset: ['accessRightsDescription']
    }

    expect(
      historyChanges(stored(), changes, { keywordNames: NO_NAMES })
    ).toEqual({
      attributeChanges: [
        {
          attributeName: 'description',
          previousValue: 'Made-up movements',
          newValue: 'Example new description'
        },
        {
          attributeName: 'domain',
          previousValue: 'ANIMAL',
          newValue: 'HOLDING'
        },
        {
          attributeName: 'creator',
          previousValue: OWNER_ID,
          newValue: STEWARD_ID
        },
        {
          attributeName: 'modificationDate',
          previousValue: day('2026-10-30'),
          newValue: day('2026-11-30')
        },
        {
          attributeName: 'accessRightsDescription',
          previousValue: 'Example access rights',
          newValue: null
        }
      ],
      itemChanges: []
    })
  })

  test('leaves out members that aren’t material: the review details, the delivery group and the Valid To Date', () => {
    const changes = {
      set: {
        lastReviewedDate: day('2026-11-30'),
        reviewFrequencyMonthQuantity: 6,
        deliveryGroupId: '00000000-0000-4000-8000-000000000101',
        validToDate: day('2027-01-01'),
        approvedByPersonId: OWNER_ID
      },
      unset: []
    }

    expect(
      historyChanges(stored(), changes, { keywordNames: NO_NAMES })
    ).toEqual({ attributeChanges: [], itemChanges: [] })
    expect(isMaterialDataAssetChange(changes)).toBe(false)
  })

  test('records each category and jurisdiction removed or added by its code, and each keyword by its ID and name', () => {
    const changes = {
      set: {
        categoryCodes: ['MOVEMENT', 'OVINE'],
        keywordIds: [CATTLE_ID, GOATS_ID]
      },
      unset: ['jurisdictionCodes']
    }
    const keywordNames = new Map([
      [SHEEP_ID, 'sheep'],
      [GOATS_ID, 'goats']
    ])

    expect(historyChanges(stored(), changes, { keywordNames })).toEqual({
      attributeChanges: [],
      itemChanges: [
        { memberName: 'categories', changeKindCode: 'REMOVED', code: 'BOVINE' },
        { memberName: 'categories', changeKindCode: 'ADDED', code: 'OVINE' },
        {
          memberName: 'keywords',
          changeKindCode: 'REMOVED',
          itemId: SHEEP_ID,
          itemName: 'sheep'
        },
        {
          memberName: 'keywords',
          changeKindCode: 'ADDED',
          itemId: GOATS_ID,
          itemName: 'goats'
        },
        {
          memberName: 'jurisdictions',
          changeKindCode: 'REMOVED',
          code: 'GB-ENG'
        }
      ]
    })
  })

  test('records a list added to a data asset that had none', () => {
    expect(
      historyChanges(
        stored({ keywordIds: undefined }),
        { set: { keywordIds: [GOATS_ID] }, unset: [] },
        { keywordNames: NO_NAMES }
      ).itemChanges
    ).toEqual([
      { memberName: 'keywords', changeKindCode: 'ADDED', itemId: GOATS_ID }
    ])
  })
})

describe('#publicationStateEffect', () => {
  test('Q41: a material change sends a published data asset back to Draft', () => {
    expect(
      publicationStateEffect(
        stored(),
        { set: { description: 'Example' }, unset: [] },
        { today: TODAY }
      )
    ).toEqual({ material: true, returnedToDraft: true })
  })

  test('Q41: a change that isn’t material keeps it published', () => {
    expect(
      publicationStateEffect(
        stored(),
        { set: { lastReviewedDate: day('2026-12-01') }, unset: [] },
        { today: TODAY }
      )
    ).toEqual({ material: false, returnedToDraft: false })
  })

  test('S10, BQ21: a lifecycle state change is material, so a published data asset goes back to Draft', () => {
    expect(
      publicationStateEffect(
        stored(),
        { set: { lifecycleStateCode: 'DEPRECATED' }, unset: [] },
        { today: TODAY }
      ).returnedToDraft
    ).toBe(true)
  })

  test('a material change to a draft keeps it a draft', () => {
    expect(
      publicationStateEffect(
        stored({ publicationStateCode: 'DRAFT' }),
        { set: { description: 'Example' }, unset: [] },
        { today: TODAY }
      )
    ).toEqual({ material: true, returnedToDraft: false })
  })

  test('Q42: a deprecated data asset stays deprecated after a material change that keeps it complete', () => {
    expect(
      publicationStateEffect(
        stored({ publicationStateCode: 'DEPRECATED' }),
        { set: { description: 'Example', keywordIds: [GOATS_ID] }, unset: [] },
        { today: TODAY }
      )
    ).toEqual({ material: true, returnedToDraft: false })
  })

  test('Q42: a change that would make a deprecated data asset newly fail a publication check is refused, with every check', () => {
    expect(
      publicationStateEffect(
        stored({ publicationStateCode: 'DEPRECATED' }),
        { set: {}, unset: ['keywordIds', 'domainCode'] },
        { today: TODAY }
      )
    ).toEqual({
      refusals: [
        {
          code: 'ATTRIBUTE_OUTSTANDING',
          message: 'Domain is outstanding',
          member: 'domain'
        },
        {
          code: 'KEYWORD_REQUIRED',
          message: 'At least one Keyword is required',
          member: 'keywords'
        }
      ]
    })
  })

  test('Q42: a deprecated data asset that already failed a check can still be changed', () => {
    expect(
      publicationStateEffect(
        stored({ publicationStateCode: 'DEPRECATED', domainCode: undefined }),
        { set: { description: 'Example' }, unset: [] },
        { today: TODAY }
      )
    ).toEqual({ material: true, returnedToDraft: false })
  })
})

test('#returnToDraftChanges records the publication state going from PUBLISHED to DRAFT', () => {
  expect(returnToDraftChanges()).toEqual({
    attributeChanges: [
      {
        attributeName: 'publicationState',
        previousValue: 'PUBLISHED',
        newValue: 'DRAFT'
      }
    ],
    itemChanges: []
  })
})

describe('#changeHistoryEntries (BD6, A9)', () => {
  const recorded = {
    attributeChanges: [
      { attributeName: 'description', previousValue: 'A', newValue: 'B' }
    ],
    itemChanges: []
  }
  const madeBy = {
    userId: '00000000-0000-4000-8000-0000000000a1',
    roleCode: 'DATA_STEWARD'
  }
  const now = new Date('2026-12-02T10:00:00.000Z')

  test('records nothing for a change that isn’t material', () => {
    expect(
      changeHistoryEntries(recorded, {
        effect: { material: false, returnedToDraft: false },
        madeBy,
        now
      })
    ).toEqual([])
  })

  test('records a CHANGED entry with who made it, the role and when', () => {
    expect(
      changeHistoryEntries(recorded, {
        effect: { material: true, returnedToDraft: false },
        madeBy,
        now
      })
    ).toEqual([
      {
        changeTypeCode: 'CHANGED',
        madeByRoleCode: 'DATA_STEWARD',
        attributeChanges: recorded.attributeChanges,
        itemChanges: [],
        systemCreatedDateTime: now,
        systemCreatedByUserId: madeBy.userId
      }
    ])
  })

  test('records the return to Draft a millisecond later, so "newest first" lists it before the change', () => {
    const entries = changeHistoryEntries(recorded, {
      effect: { material: true, returnedToDraft: true },
      madeBy,
      now
    })

    expect(entries.map(({ changeTypeCode }) => changeTypeCode)).toEqual([
      'CHANGED',
      'RETURNED_TO_DRAFT'
    ])
    expect(entries[1].systemCreatedDateTime).toEqual(
      new Date('2026-12-02T10:00:00.001Z')
    )
    expect(entries[1].attributeChanges).toEqual(
      returnToDraftChanges().attributeChanges
    )
  })
})

test('#auditedChange names each material member once, and the publication state after a return to Draft, and nothing for a change that isn’t material', () => {
  const recorded = {
    attributeChanges: [{ attributeName: 'description' }],
    itemChanges: [{ memberName: 'keywords' }, { memberName: 'keywords' }]
  }

  expect(
    auditedChange(recorded, { material: true, returnedToDraft: true })
  ).toEqual({ memberNames: ['description', 'keywords', 'publicationState'] })
  expect(
    auditedChange(recorded, { material: true, returnedToDraft: false })
  ).toEqual({ memberNames: ['description', 'keywords'] })
  expect(
    auditedChange(recorded, { material: false, returnedToDraft: false })
  ).toEqual({})
})

test('every changeable member is named once, and saved in its own field', () => {
  const names = CHANGEABLE_MEMBERS.map(({ name }) => name)
  const fields = CHANGEABLE_MEMBERS.map(({ field }) => field)

  expect(new Set(names).size).toBe(names.length)
  expect(new Set(fields).size).toBe(fields.length)
})
