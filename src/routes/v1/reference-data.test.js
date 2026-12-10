import { randomUUID } from 'node:crypto'

import { MAX_REFERENCE_LIST_VALUES } from '#/common/constants/limits.js'
import { roles } from '#/common/constants/roles.js'
import {
  collectionNames,
  referenceCollectionNames
} from '#/database/collection-names.js'
import {
  relationshipTypes,
  securityClassifications,
  updateFrequencies
} from '#/reference-data/code-lists.js'
import { referenceValues } from '#/reference-data/reference-values.js'
import { newId } from '#/repositories/ids.js'
import {
  bearerHeaders,
  entraEnv,
  serveSigningKeys,
  testUser
} from '#test/helpers/access-tokens.js'
import {
  expectErrorToMatchOpenApi,
  expectResponseToMatchOpenApi
} from '#test/helpers/openapi.js'

const JSON_API = 'application/vnd.api+json'
const LIST_CACHE_CONTROL = 'public, max-age=300'
const NO_STORE = 'no-store'
// High enough that this file's changes never reach the rate limit, which
// has its own test below
const CHANGES_PER_MINUTE_FOR_TESTS = '10000'
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const CODE_POINTER = '/data/attributes/code'
const NAME_POINTER = '/data/attributes/name'

const {
  organisationTypes,
  dataAssetTypes,
  domains,
  dataAssetLifecycleStates,
  publicationStates,
  categories,
  jurisdictions,
  dataAssetGovernanceRoles,
  distributionTypes,
  accessMethods,
  distributionFormats,
  authenticationMethods,
  licences
} = collectionNames

// The 13 lists an administrator can add to: the story, the list's name in
// the story, its type and address, and a made-up new value
const ADDABLE_LISTS = [
  [
    'S02',
    'Organisation Type',
    organisationTypes,
    '/v1/organisation-types',
    {
      code: 'NON_MINISTERIAL_DEPARTMENT',
      name: 'Non-ministerial Department',
      description: 'An example of a new organisation type'
    }
  ],
  [
    'S08',
    'Data Asset Type',
    dataAssetTypes,
    '/v1/data-asset-types',
    {
      code: 'GEOSPATIAL_DATA',
      name: 'Geospatial Data',
      description: 'An example of a new data asset type'
    }
  ],
  [
    'S09',
    'Domain',
    domains,
    '/v1/domains',
    {
      code: 'WELFARE',
      name: 'Welfare',
      description: 'An example of a new domain'
    }
  ],
  [
    'S10',
    'Data Asset Lifecycle State',
    dataAssetLifecycleStates,
    '/v1/data-asset-lifecycle-states',
    {
      code: 'SUSPENDED',
      name: 'Suspended',
      description: 'An example of a new lifecycle state'
    }
  ],
  [
    'S11',
    'Publication State',
    publicationStates,
    '/v1/publication-states',
    {
      code: 'UNDER_REVIEW',
      name: 'Under Review',
      description: 'An example of a new publication state'
    }
  ],
  [
    'S13',
    'Category',
    categories,
    '/v1/categories',
    {
      code: 'GOATS',
      name: 'Goats',
      description: 'An example of a new category',
      vocabularyReference: 'https://vocabulary.example.gov.uk/categories/goats'
    }
  ],
  [
    'S15',
    'Jurisdiction',
    jurisdictions,
    '/v1/jurisdictions',
    {
      code: 'GB-EAW',
      name: 'England and Wales',
      description: 'An example of a new jurisdiction',
      reference: 'https://www.example.gov.uk/jurisdictions/gb-eaw'
    }
  ],
  [
    'S17',
    'Data Asset Governance Role',
    dataAssetGovernanceRoles,
    '/v1/data-asset-governance-roles',
    {
      code: 'INFORMATION_ASSET_OWNER',
      name: 'Information Asset Owner',
      description: 'An example of a new governance role'
    }
  ],
  [
    'S19',
    'Distribution Type',
    distributionTypes,
    '/v1/distribution-types',
    {
      code: 'REPORT',
      name: 'Report',
      description: 'An example of a new distribution type'
    }
  ],
  [
    'S20',
    'Access Method',
    accessMethods,
    '/v1/access-methods',
    {
      code: 'GRAPHQL_API',
      name: 'GraphQL API',
      description: 'An example of a new access method'
    }
  ],
  [
    'S21',
    'Distribution Format',
    distributionFormats,
    '/v1/distribution-formats',
    {
      code: 'GEOJSON',
      name: 'GeoJSON',
      description: 'An example of a new distribution format',
      mediaType: 'application/geo+json'
    }
  ],
  [
    'S22',
    'Authentication Method',
    authenticationMethods,
    '/v1/authentication-methods',
    {
      code: 'SAML',
      name: 'SAML',
      description: 'An example of a new authentication method'
    }
  ],
  [
    'S23',
    'Licence',
    licences,
    '/v1/licences',
    {
      code: 'EXAMPLE_LICENCE',
      name: 'Example Licence',
      versionNumber: '2.0',
      reference: 'https://www.example.gov.uk/licences/example/2.0'
    }
  ]
]

// The 3 code lists, held in code: the story, the list, its type, address
// and values
const CODE_LISTS = [
  [
    'S12',
    'update frequencies',
    'updateFrequencies',
    '/v1/update-frequencies',
    updateFrequencies
  ],
  [
    'S16',
    'relationship types',
    'relationshipTypes',
    '/v1/relationship-types',
    relationshipTypes
  ],
  [
    'S25',
    'security classifications',
    'securityClassifications',
    '/v1/security-classifications',
    securityClassifications
  ]
]

const DOMAINS_ADDRESS = '/v1/domains'
const CATEGORIES_ADDRESS = '/v1/categories'
const LICENCES_ADDRESS = '/v1/licences'

function listOperation(path) {
  return { method: 'GET', path }
}

function addOperation(path) {
  return { method: 'POST', path }
}

function errorsOf(response) {
  return JSON.parse(response.payload).errors
}

function codesOf(response) {
  return JSON.parse(response.payload).data.map(({ id }) => id)
}

// The same name with every letter's case swapped, such as "aPI" for "Api"
function inOtherCase(name) {
  return [...name]
    .map((letter) =>
      letter === letter.toUpperCase()
        ? letter.toLowerCase()
        : letter.toUpperCase()
    )
    .join('')
}

describe('#reference data', () => {
  let server

  beforeAll(async () => {
    vi.resetModules()
    for (const [name, value] of Object.entries(entraEnv)) {
      vi.stubEnv(name, value)
    }
    vi.stubEnv('MONGO_DATABASE', `test-${randomUUID()}`)
    vi.stubEnv('RATE_LIMIT_CHANGES_PER_MINUTE', CHANGES_PER_MINUTE_FOR_TESTS)
    await serveSigningKeys()
    const { createServer } = await import('#/server.js')
    server = await createServer()
    await server.initialize()
  })

  // Every value this file adds is the test user's, so the seeded lists stay
  afterEach(async () => {
    await Promise.all(
      referenceCollectionNames.map((collectionName) =>
        server.db
          .collection(collectionName)
          .deleteMany({ systemCreatedByUserId: testUser.oid })
      )
    )
  })

  afterAll(async () => {
    await server.db.dropDatabase()
    await server.stop({ timeout: 0 })
    vi.unstubAllEnvs()
    globalThis.fetchMock.resetMocks()
  })

  async function readList(
    path,
    { userRoles = [roles.catalogueUser], url = path, headers = {} } = {}
  ) {
    return server.inject({
      method: 'GET',
      url,
      headers: {
        accept: JSON_API,
        ...(await bearerHeaders(userRoles)),
        ...headers
      }
    })
  }

  async function addValue(
    path,
    data,
    { userRoles = [roles.administrator], headers = {} } = {}
  ) {
    return server.inject({
      method: 'POST',
      url: path,
      headers: {
        accept: JSON_API,
        'content-type': JSON_API,
        ...(await bearerHeaders(userRoles)),
        ...headers
      },
      payload: JSON.stringify({ data })
    })
  }

  // The codes in a list now, as everyone reads it
  async function codesIn(path) {
    return codesOf(await readList(path))
  }

  describe('reading the reference lists', () => {
    test.each(ADDABLE_LISTS)(
      '%s: gives every %s value, cached for 5 minutes',
      async (_story, _list, type, path) => {
        const response = await readList(path)

        expect(response.statusCode).toBe(200)
        await expectResponseToMatchOpenApi(response, listOperation(path))
        expect(response.headers['content-type']).toBe(JSON_API)
        expect(response.headers['cache-control']).toBe(LIST_CACHE_CONTROL)
        expect(response.headers.vary).toMatch(/\bauthorization\b/i)

        const { data, meta } = JSON.parse(response.payload)
        const seededCodes = referenceValues[type].map(({ code }) => code)
        expect(data.map(({ id }) => id).sort()).toEqual([...seededCodes].sort())
        expect(meta).toEqual({ total: seededCodes.length })
        for (const resource of data) {
          expect(resource.type).toBe(type)
          expect(resource.id).toBe(resource.attributes.code)
          expect(resource.meta.systemCreatedDateTime).toMatch(ISO_DATE_TIME)
        }
      }
    )

    test('gives the values by name, A to Z, ignoring case', async () => {
      await addValue(DOMAINS_ADDRESS, {
        type: domains,
        attributes: { code: 'AQUACULTURE', name: 'aquaculture' }
      })

      const response = await readList(DOMAINS_ADDRESS)
      const names = JSON.parse(response.payload).data.map(
        ({ attributes }) => attributes.name
      )

      expect(names.slice(0, 5)).toEqual([
        'Address',
        'Animal',
        'Animal Health',
        'aquaculture',
        'Assurance'
      ])
    })

    test('gives each value’s code, name and description, never its internal ID or who added it', async () => {
      const response = await readList('/v1/data-asset-types')

      expect(JSON.parse(response.payload).data).toContainEqual({
        type: dataAssetTypes,
        id: 'MASTER_DATA',
        attributes: {
          code: 'MASTER_DATA',
          name: 'Master Data',
          description:
            'Core business entities such as animals, holdings and keepers'
        },
        meta: { systemCreatedDateTime: expect.stringMatching(ISO_DATE_TIME) }
      })
      expect(response.payload).not.toContain('_id')
      expect(response.payload).not.toContain('systemCreatedByUserId')
    })

    test('S21: A format records its media type, and AVRO and HARD_COPY have none', async () => {
      const response = await readList('/v1/distribution-formats')
      const formats = new Map(
        JSON.parse(response.payload).data.map(({ id, attributes }) => [
          id,
          attributes
        ])
      )

      expect(formats.get('CSV').mediaType).toBe('text/csv')
      expect(formats.get('AVRO')).not.toHaveProperty('mediaType')
      expect(formats.get('HARD_COPY')).not.toHaveProperty('mediaType')
    })

    test('S23: a licence has a version and a reference, and no description', async () => {
      const response = await readList(LICENCES_ADDRESS)
      const { data } = JSON.parse(response.payload)

      expect(data).toContainEqual(
        expect.objectContaining({
          id: 'OGL',
          attributes: expect.objectContaining({
            versionNumber: '3.0',
            reference: expect.stringMatching(/^https:\/\//)
          })
        })
      )
      for (const { attributes } of data) {
        expect(attributes).not.toHaveProperty('description')
      }
    })

    test.each(CODE_LISTS)(
      '%s: gives the %s held in code, in the story’s order, cached for 5 minutes',
      async (_story, _list, type, path, values) => {
        const response = await readList(path)

        expect(response.statusCode).toBe(200)
        await expectResponseToMatchOpenApi(response, listOperation(path))
        expect(response.headers['cache-control']).toBe(LIST_CACHE_CONTROL)
        expect(response.headers.vary).toMatch(/\bauthorization\b/i)
        expect(JSON.parse(response.payload)).toEqual({
          data: values.map((value) => ({
            type,
            id: value.code,
            attributes: { ...value }
          })),
          meta: { total: values.length }
        })
      }
    )

    test('S16: Relationships show under their Relationship Type name', async () => {
      const response = await readList('/v1/relationship-types')

      expect(JSON.parse(response.payload).data).toContainEqual(
        expect.objectContaining({
          id: 'REPLACED_BY',
          attributes: expect.objectContaining({ name: 'Replaced by' })
        })
      )
    })

    test('S16, LDATSPR-69: gives each Relationship Type its meaning in the data architect’s words', async () => {
      const response = await readList('/v1/relationship-types')

      expect(
        JSON.parse(response.payload).data.map(({ id, attributes }) => [
          id,
          attributes.name,
          attributes.description
        ])
      ).toEqual([
        [
          'DERIVED_FROM',
          'Derived from',
          'The Data Asset is derived from the target'
        ],
        ['RELATED_TO', 'Related to', 'The Data Asset is related to the target'],
        [
          'REFERENCED_BY',
          'Referenced by',
          'The Data Asset is referenced by the target'
        ],
        ['REPLACES', 'Replaces', 'The Data Asset replaces the target'],
        [
          'REPLACED_BY',
          'Replaced by',
          'The Data Asset is replaced by the target'
        ]
      ])
    })

    test.each([
      ['a catalogue user', [roles.catalogueUser]],
      ['a data steward', [roles.dataSteward]],
      ['a catalogue administrator', [roles.administrator]]
    ])('lets %s read them', async (_user, userRoles) => {
      for (const path of [DOMAINS_ADDRESS, '/v1/update-frequencies']) {
        const response = await readList(path, { userRoles })

        expect(response.statusCode, path).toBe(200)
        await expectResponseToMatchOpenApi(response, listOperation(path))
      }
    })

    test('refuses a request with no token with 401, which is never cached', async () => {
      const response = await server.inject({
        method: 'GET',
        url: DOMAINS_ADDRESS
      })

      expect(response.statusCode).toBe(401)
      await expectResponseToMatchOpenApi(
        response,
        listOperation(DOMAINS_ADDRESS)
      )
      expect(response.headers['cache-control']).toBe(NO_STORE)
    })

    test.each([
      ['no catalogue role', []],
      ['only the DataOwner role', [roles.dataOwner]]
    ])(
      'refuses a user with %s with 403 FORBIDDEN, which is never cached',
      async (_scenario, userRoles) => {
        const response = await readList(DOMAINS_ADDRESS, { userRoles })

        expect(response.statusCode).toBe(403)
        await expectResponseToMatchOpenApi(
          response,
          listOperation(DOMAINS_ADDRESS)
        )
        expect(errorsOf(response)[0].code).toBe('FORBIDDEN')
        expect(response.headers['cache-control']).toBe(NO_STORE)
      }
    )

    test('refuses a query parameter with 400 INVALID_QUERY_PARAMETER, which is never cached', async () => {
      const response = await readList(DOMAINS_ADDRESS, {
        url: `${DOMAINS_ADDRESS}?page[size]=1`
      })

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(
        response,
        listOperation(DOMAINS_ADDRESS)
      )
      expect(errorsOf(response)).toEqual([
        expect.objectContaining({
          code: 'INVALID_QUERY_PARAMETER',
          source: { parameter: 'page[size]' }
        })
      ])
      expect(response.headers['cache-control']).toBe(NO_STORE)
    })

    test('refuses a request that only accepts plain JSON with 406 NOT_ACCEPTABLE', async () => {
      const response = await readList(DOMAINS_ADDRESS, {
        headers: { accept: 'application/json' }
      })

      expect(response.statusCode).toBe(406)
      await expectResponseToMatchOpenApi(
        response,
        listOperation(DOMAINS_ADDRESS)
      )
    })
  })

  describe('adding a reference value', () => {
    test.each(ADDABLE_LISTS)(
      '%s: Add a new %s value',
      async (_story, _list, type, path, attributes) => {
        const response = await addValue(path, { type, attributes })

        expect(response.statusCode).toBe(201)
        await expectResponseToMatchOpenApi(response, addOperation(path))
        expect(response.headers['content-type']).toBe(JSON_API)
        expect(response.headers['cache-control']).toBe(NO_STORE)
        // A reference value has no address of its own (A7)
        expect(response.headers.location).toBeUndefined()
        expect(JSON.parse(response.payload)).toEqual({
          data: {
            type,
            id: attributes.code,
            attributes,
            meta: {
              systemCreatedDateTime: expect.stringMatching(ISO_DATE_TIME)
            }
          }
        })
        expect(await codesIn(path)).toContain(attributes.code)
      }
    )

    test.each(ADDABLE_LISTS)(
      '%s: %s codes and names are unique',
      async (_story, _list, type, path, attributes) => {
        const [seeded] = referenceValues[type]

        const codeInUse = await addValue(path, {
          type,
          attributes: { ...attributes, code: seeded.code }
        })
        const nameInUse = await addValue(path, {
          type,
          attributes: { ...attributes, name: inOtherCase(seeded.name) }
        })

        expect(codeInUse.statusCode).toBe(409)
        await expectResponseToMatchOpenApi(codeInUse, addOperation(path))
        expect(errorsOf(codeInUse)).toEqual([
          {
            status: '409',
            code: 'CODE_IN_USE',
            title: 'Code already in use',
            detail: 'The code is already in use',
            source: { pointer: CODE_POINTER }
          }
        ])
        expect(nameInUse.statusCode).toBe(409)
        await expectResponseToMatchOpenApi(nameInUse, addOperation(path))
        expect(errorsOf(nameInUse)).toEqual([
          {
            status: '409',
            code: 'NAME_IN_USE',
            title: 'Name already in use',
            detail: 'The name is already in use',
            source: { pointer: NAME_POINTER }
          }
        ])
        expect(await codesIn(path)).toHaveLength(referenceValues[type].length)
      }
    )

    test('says when both the code and the name are in use', async () => {
      const response = await addValue(DOMAINS_ADDRESS, {
        type: domains,
        attributes: { code: 'ANIMAL', name: 'animal' }
      })

      expect(response.statusCode).toBe(409)
      await expectResponseToMatchOpenApi(
        response,
        addOperation(DOMAINS_ADDRESS)
      )
      expect(errorsOf(response).map(({ code }) => code)).toEqual([
        'CODE_IN_USE',
        'NAME_IN_USE'
      ])
    })

    test('refuses a name that differs only in case from one an administrator added', async () => {
      await addValue(DOMAINS_ADDRESS, {
        type: domains,
        attributes: { code: 'WELFARE', name: 'Welfare' }
      })

      const response = await addValue(DOMAINS_ADDRESS, {
        type: domains,
        attributes: { code: 'ANIMAL_WELFARE', name: 'wELFARE' }
      })

      expect(response.statusCode).toBe(409)
      await expectResponseToMatchOpenApi(
        response,
        addOperation(DOMAINS_ADDRESS)
      )
      expect(errorsOf(response)[0].code).toBe('NAME_IN_USE')
    })

    test('refuses a name that differs only in how its accents are encoded', async () => {
      await addValue(DOMAINS_ADDRESS, {
        type: domains,
        attributes: { code: 'CAFE', name: 'Caf\u00e9' }
      })

      const response = await addValue(DOMAINS_ADDRESS, {
        type: domains,
        attributes: { code: 'CAFE_2', name: 'Cafe\u0301' }
      })

      expect(response.statusCode).toBe(409)
      expect(errorsOf(response)[0].code).toBe('NAME_IN_USE')
    })

    test('refuses a code that differs only in case, because codes are capital letters', async () => {
      const response = await addValue(DOMAINS_ADDRESS, {
        type: domains,
        attributes: { code: 'animal', name: 'Animals' }
      })

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(
        response,
        addOperation(DOMAINS_ADDRESS)
      )
      expect(errorsOf(response)).toEqual([
        expect.objectContaining({
          code: 'INVALID_FORMAT',
          source: { pointer: CODE_POINTER }
        })
      ])
    })

    test('saves a name and description trimmed', async () => {
      const response = await addValue(DOMAINS_ADDRESS, {
        type: domains,
        attributes: {
          code: 'WELFARE',
          name: '  Welfare  ',
          description: ' An example of a new domain '
        }
      })

      expect(response.statusCode).toBe(201)
      expect(JSON.parse(response.payload).data.attributes).toEqual({
        code: 'WELFARE',
        name: 'Welfare',
        description: 'An example of a new domain'
      })
    })

    test('leaves out a blank optional description and reference', async () => {
      const response = await addValue(CATEGORIES_ADDRESS, {
        type: categories,
        attributes: {
          code: 'GOATS',
          name: 'Goats',
          description: '  ',
          vocabularyReference: ''
        }
      })

      expect(response.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(
        response,
        addOperation(CATEGORIES_ADDRESS)
      )
      expect(JSON.parse(response.payload).data.attributes).toEqual({
        code: 'GOATS',
        name: 'Goats'
      })
    })

    test('refuses a name that would show reversed, with 400 INVALID_FORMAT', async () => {
      const response = await addValue(DOMAINS_ADDRESS, {
        type: domains,
        attributes: { code: 'WELFARE', name: 'Welfare \u202Eeman' }
      })

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(
        response,
        addOperation(DOMAINS_ADDRESS)
      )
      expect(errorsOf(response)).toEqual([
        expect.objectContaining({
          code: 'INVALID_FORMAT',
          source: { pointer: NAME_POINTER }
        })
      ])
    })

    test.each(['API', 'EVENT_STREAM', 'FILE', 'DATABASE_VIEW'])(
      'S08: refuses %s as a new Data Asset Type, because delivery mechanisms belong to Distribution Type',
      async (code) => {
        const path = '/v1/data-asset-types'

        const response = await addValue(path, {
          type: dataAssetTypes,
          attributes: { code, name: `Example ${code}` }
        })

        expect(response.statusCode).toBe(422)
        await expectResponseToMatchOpenApi(response, addOperation(path))
        expect(errorsOf(response)).toEqual([
          {
            status: '422',
            code: 'DELIVERY_MECHANISM_NOT_A_TYPE',
            title: 'Not a data asset type',
            detail: 'Delivery mechanisms belong to Distribution Type',
            source: { pointer: CODE_POINTER }
          }
        ])
        expect(await codesIn(path)).not.toContain(code)
      }
    )

    test('S08: lets a delivery mechanism’s code be used in another list', async () => {
      const path = '/v1/access-methods'

      const response = await addValue(path, {
        type: accessMethods,
        attributes: { code: 'API', name: 'Example API access' }
      })

      expect(response.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(response, addOperation(path))
    })

    test.each([
      [
        'a vocabulary reference',
        CATEGORIES_ADDRESS,
        categories,
        'vocabularyReference',
        'javascript:alert(1)'
      ],
      [
        'a jurisdiction reference',
        '/v1/jurisdictions',
        jurisdictions,
        'reference',
        'ftp://files.example.gov.uk/jurisdictions'
      ],
      [
        'a licence reference',
        LICENCES_ADDRESS,
        licences,
        'reference',
        'data:text/html,example'
      ]
    ])(
      'BQ24: refuses %s that isn’t https or http with 400 INVALID_URI',
      async (_description, path, type, member, address) => {
        const response = await addValue(path, {
          type,
          attributes: {
            code: 'NEW_VALUE',
            name: 'New value',
            [member]: address
          }
        })

        expect(response.statusCode).toBe(400)
        await expectResponseToMatchOpenApi(response, addOperation(path))
        expect(errorsOf(response)).toEqual([
          {
            status: '400',
            code: 'INVALID_URI',
            title: 'Invalid URI',
            detail: 'The reference must be a valid URI',
            source: { pointer: `/data/attributes/${member}` }
          }
        ])
        expect(await codesIn(path)).not.toContain('NEW_VALUE')
      }
    )

    test('BQ24: accepts an http reference', async () => {
      const response = await addValue(CATEGORIES_ADDRESS, {
        type: categories,
        attributes: {
          code: 'GOATS',
          name: 'Goats',
          vocabularyReference: 'http://vocabulary.example.gov.uk/goats'
        }
      })

      expect(response.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(
        response,
        addOperation(CATEGORIES_ADDRESS)
      )
    })

    test.each([
      [
        'an attribute no list has',
        DOMAINS_ADDRESS,
        {
          type: domains,
          attributes: { code: 'A', name: 'A', colour: 'green' }
        },
        '/data/attributes/colour'
      ],
      [
        'a description on a licence, which has none',
        LICENCES_ADDRESS,
        {
          type: licences,
          attributes: { code: 'A', name: 'A', description: 'Not allowed' }
        },
        '/data/attributes/description'
      ],
      [
        'another list’s attribute',
        DOMAINS_ADDRESS,
        {
          type: domains,
          attributes: { code: 'A', name: 'A', mediaType: 'text/csv' }
        },
        '/data/attributes/mediaType'
      ],
      [
        'relationships',
        DOMAINS_ADDRESS,
        {
          type: domains,
          attributes: { code: 'A', name: 'A' },
          relationships: {}
        },
        '/data/relationships'
      ]
    ])(
      'refuses %s with 400 UNKNOWN_MEMBER, never ignoring it',
      async (_description, path, data, pointer) => {
        const response = await addValue(path, data)

        expect(response.statusCode).toBe(400)
        await expectResponseToMatchOpenApi(response, addOperation(path))
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({
            code: 'UNKNOWN_MEMBER',
            source: { pointer }
          })
        ])
      }
    )

    test('refuses a client-generated id with 403 READ_ONLY', async () => {
      const response = await addValue(DOMAINS_ADDRESS, {
        type: domains,
        id: 'WELFARE',
        attributes: { code: 'WELFARE', name: 'Welfare' }
      })

      expect(response.statusCode).toBe(403)
      await expectResponseToMatchOpenApi(
        response,
        addOperation(DOMAINS_ADDRESS)
      )
      expect(errorsOf(response)).toEqual([
        expect.objectContaining({
          code: 'READ_ONLY',
          source: { pointer: '/data/id' }
        })
      ])
      expect(await codesIn(DOMAINS_ADDRESS)).not.toContain('WELFARE')
    })

    test('refuses another list’s type with 409 ID_MISMATCH', async () => {
      const response = await addValue(DOMAINS_ADDRESS, {
        type: categories,
        attributes: { code: 'WELFARE', name: 'Welfare' }
      })

      expect(response.statusCode).toBe(409)
      await expectResponseToMatchOpenApi(
        response,
        addOperation(DOMAINS_ADDRESS)
      )
      expect(errorsOf(response)).toEqual([
        expect.objectContaining({
          code: 'ID_MISMATCH',
          source: { pointer: '/data/type' }
        })
      ])
    })

    test('reports every problem at once', async () => {
      const response = await addValue(DOMAINS_ADDRESS, {
        type: domains,
        attributes: { description: 'D'.repeat(2001) }
      })

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(
        response,
        addOperation(DOMAINS_ADDRESS)
      )
      const errors = errorsOf(response)
      expect(errors).toHaveLength(3)
      expect(errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'REQUIRED',
            source: { pointer: CODE_POINTER }
          }),
          expect.objectContaining({
            code: 'REQUIRED',
            source: { pointer: NAME_POINTER }
          }),
          expect.objectContaining({
            code: 'TOO_LONG',
            source: { pointer: '/data/attributes/description' }
          })
        ])
      )
    })

    test.each([
      [
        'a name of only spaces',
        'REQUIRED',
        { code: 'A', name: '   ' },
        NAME_POINTER
      ],
      [
        'a name over 200 characters',
        'TOO_LONG',
        { code: 'A', name: 'N'.repeat(201) },
        NAME_POINTER
      ],
      [
        'a code over 50 characters',
        'TOO_LONG',
        { code: 'C'.repeat(51), name: 'A' },
        CODE_POINTER
      ],
      [
        'a code with a space',
        'INVALID_FORMAT',
        { code: 'NEW VALUE', name: 'A' },
        CODE_POINTER
      ],
      [
        'a name that isn’t text',
        'INVALID_FORMAT',
        { code: 'A', name: 42 },
        NAME_POINTER
      ],
      [
        'a query operator as the code',
        'INVALID_FORMAT',
        { code: { $ne: null }, name: 'A' },
        CODE_POINTER
      ]
    ])(
      'refuses %s with 400 %s',
      async (_description, code, attributes, pointer) => {
        const response = await addValue(DOMAINS_ADDRESS, {
          type: domains,
          attributes
        })

        expect(response.statusCode).toBe(400)
        await expectResponseToMatchOpenApi(
          response,
          addOperation(DOMAINS_ADDRESS)
        )
        expect(errorsOf(response)).toEqual([
          expect.objectContaining({ code, source: { pointer } })
        ])
      }
    )

    test('refuses a reference over 2,048 characters with 400 TOO_LONG', async () => {
      const start = 'https://vocabulary.example.gov.uk/'

      const response = await addValue(CATEGORIES_ADDRESS, {
        type: categories,
        attributes: {
          code: 'GOATS',
          name: 'Goats',
          vocabularyReference: start + 'a'.repeat(2049 - start.length)
        }
      })

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(
        response,
        addOperation(CATEGORIES_ADDRESS)
      )
      expect(errorsOf(response)[0].code).toBe('TOO_LONG')
    })

    test.each([
      ['no body', undefined],
      ['a body that isn’t JSON', 'not json'],
      ['a list instead of a document', '[]']
    ])(
      'refuses %s with 400 INVALID_DOCUMENT',
      async (_description, payload) => {
        const response = await server.inject({
          method: 'POST',
          url: DOMAINS_ADDRESS,
          headers: {
            'content-type': JSON_API,
            ...(await bearerHeaders([roles.administrator]))
          },
          payload
        })

        expect(response.statusCode).toBe(400)
        await expectResponseToMatchOpenApi(
          response,
          addOperation(DOMAINS_ADDRESS)
        )
        expect(errorsOf(response)[0].code).toBe('INVALID_DOCUMENT')
      }
    )

    test.each([
      ['plain JSON', 'application/json'],
      [
        'JSON:API with an extension',
        `${JSON_API}; ext="https://example.gov.uk/ext"`
      ]
    ])(
      'refuses a body sent as %s with 415 UNSUPPORTED_MEDIA_TYPE',
      async (_description, contentType) => {
        const response = await addValue(
          DOMAINS_ADDRESS,
          { type: domains, attributes: { code: 'WELFARE', name: 'Welfare' } },
          { headers: { 'content-type': contentType } }
        )

        expect(response.statusCode).toBe(415)
        await expectResponseToMatchOpenApi(
          response,
          addOperation(DOMAINS_ADDRESS)
        )
        expect(await codesIn(DOMAINS_ADDRESS)).not.toContain('WELFARE')
      }
    )

    test.each([
      ['a catalogue user', [roles.catalogueUser]],
      ['a data steward', [roles.dataSteward]],
      ['a user with no catalogue role', []],
      ['a user with only the DataOwner role', [roles.dataOwner]]
    ])(
      'refuses %s with 403 FORBIDDEN, because only administrators add values',
      async (_user, userRoles) => {
        const response = await addValue(
          DOMAINS_ADDRESS,
          { type: domains, attributes: { code: 'WELFARE', name: 'Welfare' } },
          { userRoles }
        )

        expect(response.statusCode).toBe(403)
        await expectResponseToMatchOpenApi(
          response,
          addOperation(DOMAINS_ADDRESS)
        )
        expect(errorsOf(response)[0].code).toBe('FORBIDDEN')
        expect(await codesIn(DOMAINS_ADDRESS)).not.toContain('WELFARE')
      }
    )

    test('refuses a request with no token with 401', async () => {
      const response = await server.inject({
        method: 'POST',
        url: DOMAINS_ADDRESS,
        headers: { 'content-type': JSON_API },
        payload: JSON.stringify({
          data: {
            type: domains,
            attributes: { code: 'WELFARE', name: 'Welfare' }
          }
        })
      })

      expect(response.statusCode).toBe(401)
      await expectResponseToMatchOpenApi(
        response,
        addOperation(DOMAINS_ADDRESS)
      )
      expect(response.headers['www-authenticate']).toBe('Bearer')
    })

    test.each(CODE_LISTS)(
      '%s: the %s held in code can’t be added to: 404 NOT_FOUND',
      async (_story, _list, type, path, values) => {
        const response = await addValue(path, {
          type,
          attributes: { code: 'NEW_VALUE', name: 'New value' }
        })

        expect(response.statusCode).toBe(404)
        await expectErrorToMatchOpenApi(response, 'NotFound')
        expect(errorsOf(response)[0].code).toBe('NOT_FOUND')
        expect(await codesIn(path)).toEqual(values.map(({ code }) => code))
      }
    )
  })
})

describe('#reference data rate limit', () => {
  let server

  beforeAll(async () => {
    vi.resetModules()
    for (const [name, value] of Object.entries(entraEnv)) {
      vi.stubEnv(name, value)
    }
    vi.stubEnv('MONGO_DATABASE', `test-${randomUUID()}`)
    vi.stubEnv('RATE_LIMIT_CHANGES_PER_MINUTE', '1')
    await serveSigningKeys()
    const { createServer } = await import('#/server.js')
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server.db.dropDatabase()
    await server.stop({ timeout: 0 })
    vi.unstubAllEnvs()
    globalThis.fetchMock.resetMocks()
  })

  test('counts adding a value as a change, refusing one over the limit with 429', async () => {
    const add = async (code) =>
      server.inject({
        method: 'POST',
        url: DOMAINS_ADDRESS,
        headers: {
          'content-type': JSON_API,
          ...(await bearerHeaders([roles.administrator]))
        },
        payload: JSON.stringify({
          data: { type: domains, attributes: { code, name: code } }
        })
      })

    const first = await add('FIRST')
    const second = await add('SECOND')

    expect(first.statusCode).toBe(201)
    expect(second.statusCode).toBe(429)
    await expectResponseToMatchOpenApi(second, addOperation(DOMAINS_ADDRESS))
    expect(second.headers['retry-after']).toMatch(/^\d+$/)
  })
})

describe('#reference data logs', () => {
  let server
  let lines

  // Captures what the service writes to stdout, as CDP's log sidecar reads it
  function captureLogLines() {
    const captured = []
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      captured.push(...String(chunk).split('\n').filter(Boolean))
      return true
    })
    return captured
  }

  function logLine(message) {
    return lines
      .map((line) => JSON.parse(line))
      .find((line) => line.message === message)
  }

  function auditEventsFor(action) {
    return lines
      .map((line) => JSON.parse(line))
      .filter(
        (line) => line['log.level'] === 'audit' && line.event?.action === action
      )
  }

  beforeAll(async () => {
    vi.resetModules()
    for (const [name, value] of Object.entries({
      ...entraEnv,
      MONGO_DATABASE: `test-${randomUUID()}`,
      LOG_ENABLED: 'true',
      LOG_FORMAT: 'ecs',
      LOG_LEVEL: 'info'
    })) {
      vi.stubEnv(name, value)
    }
    await serveSigningKeys()
    const { createServer } = await import('#/server.js')
    server = await createServer()
    await server.initialize()
  })

  beforeEach(() => {
    lines = captureLogLines()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await server.db.dropDatabase()
    await server.stop({ timeout: 0 })
    vi.unstubAllEnvs()
    globalThis.fetchMock.resetMocks()
  })

  test('logs one line when an administrator adds a value: the list and its code, never its name, description or who added it', async () => {
    const response = await server.inject({
      method: 'POST',
      url: DOMAINS_ADDRESS,
      headers: {
        'content-type': JSON_API,
        ...(await bearerHeaders([roles.administrator]))
      },
      payload: JSON.stringify({
        data: {
          type: domains,
          attributes: {
            code: 'WELFARE',
            name: 'Private looking name',
            description: 'Private looking description'
          }
        }
      })
    })

    expect(response.statusCode).toBe(201)
    const added = logLine('Reference value added')
    expect(added).toEqual(
      expect.objectContaining({
        'log.level': 'info',
        event: {
          category: ['database'],
          type: ['change'],
          action: 'reference-value-added',
          outcome: 'success'
        },
        referenceValue: { list: domains, code: 'WELFARE' }
      })
    )
    // BQ25 allows a user's Entra Object ID in security events only: who
    // added a value is in the record, and in the audit event
    expect(added).not.toHaveProperty('user')
    expect(auditEventsFor('reference-value-added')).toEqual([
      expect.objectContaining({
        event: expect.objectContaining({ outcome: 'success' }),
        user: { id: testUser.oid, roles: ['CATALOGUE_ADMINISTRATOR'] },
        referenceValue: { list: domains, code: 'WELFARE' }
      })
    ])
    expect(lines.join('\n')).not.toMatch(/Private looking/)
  })

  test('warns when a list reaches the most values it sends, so values left out are noticed', async () => {
    const seeded = referenceValues[domains].length
    const added = Array.from(
      { length: MAX_REFERENCE_LIST_VALUES - seeded },
      (_value, index) => ({
        _id: newId(),
        code: `EXAMPLE_${index}`,
        name: `Example domain ${index}`,
        systemCreatedDateTime: new Date(),
        systemCreatedByUserId: testUser.oid
      })
    )
    await server.db.collection(domains).insertMany(added)

    const response = await server.inject({
      method: 'GET',
      url: DOMAINS_ADDRESS,
      headers: await bearerHeaders([roles.catalogueUser])
    })

    expect(response.statusCode).toBe(200)
    expect(JSON.parse(response.payload).data).toHaveLength(
      MAX_REFERENCE_LIST_VALUES
    )
    expect(
      logLine(
        `The ${domains} list has reached the ${MAX_REFERENCE_LIST_VALUES} values a list sends, so any more are left out`
      )
    ).toEqual(
      expect.objectContaining({
        'log.level': 'warn',
        referenceValue: { list: domains }
      })
    )
  })

  test('does not warn about a list below the most values it sends', async () => {
    const response = await server.inject({
      method: 'GET',
      url: '/v1/licences',
      headers: await bearerHeaders([roles.catalogueUser])
    })

    expect(response.statusCode).toBe(200)
    expect(lines.map((line) => JSON.parse(line)['log.level'])).not.toContain(
      'warn'
    )
  })
})
