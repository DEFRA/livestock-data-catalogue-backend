import {
  DISTRIBUTIONS,
  addDistributionProblem,
  changedDistribution,
  changesToDistribution,
  distributionChangeEffect,
  distributionHistoryChanges,
  distributionProblems,
  isDistributionNameInUse,
  mayAddDistribution,
  withDistributions
} from '#/domain/distributions.js'

const TODAY = new Date('2026-12-01T00:00:00.000Z')
const FIRST_ID = '00000000-0000-4000-8000-000000000601'
const SECOND_ID = '00000000-0000-4000-8000-000000000602'
const DATA_SERVICE_ID = '00000000-0000-4000-8000-000000000501'

function distribution(id, name, fields = {}) {
  return { id, name, ...fields }
}

// Everything the publication checks need of a distribution (S26)
function complete(id, name) {
  return distribution(id, name, {
    distributionTypeCode: 'API',
    accessMethodCode: 'REST_API',
    distributionFormatCode: 'JSON',
    authenticationMethodCode: 'OAUTH2',
    licenceCode: 'OGL'
  })
}

const EVENT_STREAM = Object.freeze(
  distribution(FIRST_ID, 'Example movements stream', {
    distributionTypeCode: 'EVENT_STREAM',
    brokerReference: 'amqps://broker.example.gov.uk',
    topicName: 'example.movements'
  })
)

function dataAsset(publicationStateCode, distributions) {
  return { identifier: 'DA11111', publicationStateCode, distributions }
}

describe('#mayAddDistribution (BQ14, follow-up (d))', () => {
  test.each([
    ['DRAFT', true],
    ['PUBLISHED', true],
    ['DEPRECATED', false]
  ])('to a data asset that’s %s: %s', (state, may) => {
    expect(mayAddDistribution(dataAsset(state, []))).toBe(may)
  })
})

describe('#isDistributionNameInUse (S18)', () => {
  const asset = dataAsset('DRAFT', [
    distribution(FIRST_ID, 'Example API'),
    distribution(SECOND_ID, 'Example CSV download')
  ])

  test.each([
    ['the same name', 'Example API', true],
    ['the name in other case', 'EXAMPLE api', true],
    ['another name', 'Example event stream', false],
    ['the name with an accent, which isn’t the same', 'Exámple API', false]
  ])('%s: %s', (_scenario, name, inUse) => {
    expect(isDistributionNameInUse(asset, name)).toBe(inUse)
  })

  test('a distribution’s own name, in any case, isn’t in use when it’s renamed', () => {
    expect(
      isDistributionNameInUse(asset, 'EXAMPLE API', { exceptId: FIRST_ID })
    ).toBe(false)
    expect(
      isDistributionNameInUse(asset, 'Example CSV download', {
        exceptId: FIRST_ID
      })
    ).toBe(true)
  })

  test('a data asset with no distributions has no names in use', () => {
    expect(isDistributionNameInUse({}, 'Example API')).toBe(false)
  })
})

describe('#addDistributionProblem (S18, A8)', () => {
  test('a new name, with room in the list, can be added', () => {
    expect(
      addDistributionProblem(
        dataAsset('DRAFT', [distribution(FIRST_ID, 'Example API')]),
        { name: 'Example download' }
      )
    ).toBeNull()
  })

  test('a name in use, ignoring case: DISTRIBUTION_NAME_IN_USE', () => {
    expect(
      addDistributionProblem(
        dataAsset('DRAFT', [distribution(FIRST_ID, 'Example API')]),
        { name: 'example api' }
      )
    ).toBe(distributionProblems.nameInUse)
  })

  test('a 51st distribution: LIST_FULL', () => {
    const full = Array.from({ length: 50 }, (_, n) =>
      distribution(`id-${n}`, `Example ${n}`)
    )

    expect(
      addDistributionProblem(dataAsset('DRAFT', full), { name: 'Example new' })
    ).toBe(distributionProblems.listFull)
    expect(
      addDistributionProblem(dataAsset('DRAFT', full.slice(1)), {
        name: 'Example new'
      })
    ).toBeNull()
  })

  test('a name in use is reported before a full list, in the rules’ order', () => {
    const full = Array.from({ length: 50 }, (_, n) =>
      distribution(`id-${n}`, `Example ${n}`)
    )

    expect(
      addDistributionProblem(dataAsset('DRAFT', full), { name: 'Example 7' })
    ).toBe(distributionProblems.nameInUse)
  })
})

describe('#changesToDistribution', () => {
  test('sets the members sent with new values, and removes those sent as null', () => {
    const stored = complete(FIRST_ID, 'Example API')

    expect(
      changesToDistribution(
        { ...stored, description: 'Example description' },
        {
          name: 'Example API',
          licenceCode: 'NOT_APPLICABLE',
          description: null,
          versionNumber: null,
          byteSizeQuantity: 5_000_000_000
        }
      )
    ).toEqual({
      set: { licenceCode: 'NOT_APPLICABLE', byteSizeQuantity: 5_000_000_000 },
      unset: ['description']
    })
  })

  test('D40: the values it already has change nothing', () => {
    const stored = complete(FIRST_ID, 'Example API')

    expect(
      changesToDistribution(stored, {
        name: 'Example API',
        distributionTypeCode: 'API'
      })
    ).toEqual({ set: {}, unset: [] })
  })

  test('a name that differs only in case is a rename', () => {
    expect(
      changesToDistribution(distribution(FIRST_ID, 'Example API'), {
        name: 'Example api'
      })
    ).toEqual({ set: { name: 'Example api' }, unset: [] })
  })

  test('its name can’t be removed', () => {
    expect(() =>
      changesToDistribution(distribution(FIRST_ID, 'Example API'), {
        name: null
      })
    ).toThrow(TypeError)
  })

  test('A2, REG-BR-019: an event stream given another type loses its broker reference and topic name', () => {
    const changes = changesToDistribution(EVENT_STREAM, {
      distributionTypeCode: 'API'
    })

    expect(changes).toEqual({
      set: { distributionTypeCode: 'API' },
      unset: ['brokerReference', 'topicName']
    })
    expect(changedDistribution(EVENT_STREAM, changes)).toEqual({
      id: FIRST_ID,
      name: 'Example movements stream',
      distributionTypeCode: 'API'
    })
  })

  test('A2, REG-BR-019: an event stream whose type is removed loses its broker reference and topic name', () => {
    const changes = changesToDistribution(EVENT_STREAM, {
      distributionTypeCode: null
    })

    expect(changes).toEqual({
      set: {},
      unset: ['distributionTypeCode', 'brokerReference', 'topicName']
    })
    expect(changedDistribution(EVENT_STREAM, changes)).toEqual({
      id: FIRST_ID,
      name: 'Example movements stream'
    })
  })

  test('A2: a broker reference and topic name sent with the new type are cleared too', () => {
    expect(
      changesToDistribution(EVENT_STREAM, {
        distributionTypeCode: 'DOWNLOAD',
        brokerReference: 'kafka://broker.example.gov.uk:9092',
        topicName: 'example.other'
      })
    ).toEqual({
      set: { distributionTypeCode: 'DOWNLOAD' },
      unset: ['brokerReference', 'topicName']
    })
  })

  test('A2: an event stream that has no broker reference or topic name has nothing to clear', () => {
    expect(
      changesToDistribution(
        distribution(FIRST_ID, 'Example stream', {
          distributionTypeCode: 'EVENT_STREAM'
        }),
        { distributionTypeCode: 'API' }
      )
    ).toEqual({ set: { distributionTypeCode: 'API' }, unset: [] })
  })

  test('an event stream keeps its broker reference and topic name when its type doesn’t change', () => {
    expect(
      changesToDistribution(EVENT_STREAM, {
        distributionTypeCode: 'EVENT_STREAM',
        topicName: 'example.renamed'
      })
    ).toEqual({ set: { topicName: 'example.renamed' }, unset: [] })
  })

  test('a distribution that becomes an event stream can be given a broker reference and topic name', () => {
    expect(
      changesToDistribution(
        distribution(FIRST_ID, 'Example', { distributionTypeCode: 'API' }),
        {
          distributionTypeCode: 'EVENT_STREAM',
          brokerReference: 'amqps://broker.example.gov.uk'
        }
      )
    ).toEqual({
      set: {
        distributionTypeCode: 'EVENT_STREAM',
        brokerReference: 'amqps://broker.example.gov.uk'
      },
      unset: []
    })
  })
})

describe('#withDistributions', () => {
  test('gives the data asset these distributions, leaving the stored one as it was', () => {
    const stored = dataAsset('DRAFT', [distribution(FIRST_ID, 'Example')])

    expect(withDistributions(stored, [])).toEqual({
      ...stored,
      distributions: []
    })
    expect(stored.distributions).toHaveLength(1)
  })
})

describe('#distributionChangeEffect (rules, sections 4.1 and 4.2)', () => {
  const draft = dataAsset('DRAFT', [complete(FIRST_ID, 'Example API')])

  test.each([
    ['DRAFT', false],
    ['PUBLISHED', true]
  ])(
    'every change to a distribution is material: on a data asset that’s %s, returned to Draft: %s',
    (state, returnedToDraft) => {
      const stored = { ...draft, publicationStateCode: state }

      expect(
        distributionChangeEffect(stored, withDistributions(stored, []), {
          today: TODAY
        })
      ).toEqual({ material: true, returnedToDraft })
    }
  )

  test('Q27: removing a deprecated data asset’s only distribution is refused', () => {
    const stored = { ...draft, publicationStateCode: 'DEPRECATED' }

    expect(
      distributionChangeEffect(stored, withDistributions(stored, []), {
        today: TODAY
      })
    ).toEqual({
      refusals: [
        {
          code: 'DISTRIBUTION_REQUIRED',
          message: 'At least one Distribution is required',
          member: 'distributions'
        }
      ]
    })
  })

  test('Q42: removing a licence from a deprecated data asset’s distribution is refused, naming the member that fixes it', () => {
    const stored = { ...draft, publicationStateCode: 'DEPRECATED' }
    const { licenceCode, ...withoutLicence } = stored.distributions[0]

    expect(
      distributionChangeEffect(
        stored,
        withDistributions(stored, [withoutLicence]),
        { today: TODAY }
      ).refusals
    ).toEqual([
      expect.objectContaining({
        code: 'DISTRIBUTION_LICENCE_REQUIRED',
        member: `distributions/${FIRST_ID}/licence`
      })
    ])
  })

  test('Q42: a deprecated data asset can lose one of 2 distributions, and stays deprecated', () => {
    const stored = {
      ...draft,
      publicationStateCode: 'DEPRECATED',
      distributions: [
        complete(FIRST_ID, 'Example API'),
        complete(SECOND_ID, 'Example CSV')
      ]
    }

    expect(
      distributionChangeEffect(
        stored,
        withDistributions(stored, [stored.distributions[0]]),
        { today: TODAY }
      )
    ).toEqual({ material: true, returnedToDraft: false })
  })
})

describe('#distributionHistoryChanges (data model, section 3.11)', () => {
  test('an added or removed distribution is held by its ID and name', () => {
    expect(
      distributionHistoryChanges('ADDED', complete(FIRST_ID, 'Example API', {}))
    ).toEqual({
      attributeChanges: [],
      itemChanges: [
        {
          memberName: DISTRIBUTIONS,
          changeKindCode: 'ADDED',
          itemId: FIRST_ID,
          itemName: 'Example API'
        }
      ]
    })
  })

  test('a changed distribution also has each member it changed, by its API name, with its full old and new values', () => {
    const stored = {
      ...EVENT_STREAM,
      byteSizeQuantity: 10,
      dataServiceId: DATA_SERVICE_ID
    }
    const changes = changesToDistribution(stored, {
      name: 'Example renamed',
      distributionTypeCode: 'API',
      byteSizeQuantity: 3_000_000_000,
      dataServiceId: null
    })

    expect(distributionHistoryChanges('CHANGED', stored, { changes })).toEqual({
      attributeChanges: [],
      itemChanges: [
        {
          memberName: DISTRIBUTIONS,
          changeKindCode: 'CHANGED',
          itemId: FIRST_ID,
          itemName: 'Example renamed',
          attributeChanges: [
            {
              attributeName: 'name',
              previousValue: 'Example movements stream',
              newValue: 'Example renamed'
            },
            {
              attributeName: 'distributionType',
              previousValue: 'EVENT_STREAM',
              newValue: 'API'
            },
            {
              attributeName: 'byteSizeQuantity',
              previousValue: 10,
              newValue: 3_000_000_000
            },
            {
              attributeName: 'dataService',
              previousValue: DATA_SERVICE_ID,
              newValue: null
            },
            {
              attributeName: 'brokerReference',
              previousValue: 'amqps://broker.example.gov.uk',
              newValue: null
            },
            {
              attributeName: 'topicName',
              previousValue: 'example.movements',
              newValue: null
            }
          ]
        }
      ]
    })
  })
})
