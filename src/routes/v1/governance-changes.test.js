import { governanceEffectOn } from '#/routes/v1/governance-changes.js'

const day = (text) => new Date(`${text}T00:00:00.000Z`)
const TODAY = day('2026-12-02')

function governed() {
  return [
    {
      id: '00000000-0000-4000-8000-000000000701',
      personId: '00000000-0000-4000-8000-000000000201',
      governanceRoleCode: 'DATA_OWNER',
      effectiveFromDate: day('2026-01-01')
    },
    {
      id: '00000000-0000-4000-8000-000000000702',
      personId: '00000000-0000-4000-8000-000000000202',
      governanceRoleCode: 'DATA_STEWARD',
      effectiveFromDate: day('2026-01-01')
    }
  ]
}

function requestFor(dataAsset) {
  return { app: { dataAssetChange: { dataAsset, today: TODAY } } }
}

function refusalOf(work) {
  try {
    work()
  } catch (error) {
    return error.data.jsonApiErrors.map(({ code, meta }) => [
      code,
      meta?.member
    ])
  }
  return []
}

describe('#governanceEffectOn (rules, sections 4.1 and 4.2)', () => {
  const deprecated = {
    publicationStateCode: 'DEPRECATED',
    domainCode: 'ANIMAL',
    governanceAssignments: governed()
  }

  test('a governance change that newly breaks BQ26 gets the governance code', () => {
    const after = {
      ...deprecated,
      governanceAssignments: [governed()[0]]
    }

    expect(
      refusalOf(() => governanceEffectOn(requestFor(deprecated), after))
    ).toEqual([['DEPRECATED_NEEDS_DATA_STEWARD', undefined]])
  })

  test('fails closed: any other publication check a change would newly fail gets 409 DEPRECATED_MUST_STAY_COMPLETE', () => {
    const after = { ...deprecated, domainCode: undefined }

    expect(
      refusalOf(() => governanceEffectOn(requestFor(deprecated), after))
    ).toEqual([['DEPRECATED_MUST_STAY_COMPLETE', 'domain']])
  })

  test('a change that keeps it complete is material, and keeps it deprecated', () => {
    expect(
      governanceEffectOn(requestFor(deprecated), { ...deprecated })
    ).toEqual({ material: true, returnedToDraft: false })
  })
})
