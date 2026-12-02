import { collectionNames } from '#/database/collection-names.js'
import {
  auditEventsIn,
  captureStdout,
  logLinesIn,
  seedOrganisationAndPeople,
  sender,
  startDataAssetServer,
  stopDataAssetServer,
  users
} from '#test/helpers/data-assets.js'
import { expectResponseToMatchOpenApi } from '#test/helpers/openapi.js'

vi.mock('@defra/hapi-auth-oidc', async () =>
  (await import('#test/helpers/web-identity.js')).hapiAuthOidcStandIn()
)

const ADDRESS = '/v1/keywords'
const LIST = Object.freeze({ method: 'GET', path: ADDRESS })
const FIND_OR_ADD = Object.freeze({ method: 'POST', path: ADDRESS })
const NAME_POINTER = '/data/attributes/name'

function bodyOf(response) {
  return JSON.parse(response.payload)
}

function codesOf(response) {
  return bodyOf(response).errors.map(({ code }) => code)
}

function keywordDocument(attributes, data = {}) {
  return { data: { type: 'keywords', attributes, ...data } }
}

function storedKeywords(db) {
  return db.collection(collectionNames.keywords).find({}).toArray()
}

describe('#keywords', () => {
  let server
  let send
  let lines

  beforeAll(async () => {
    let stub
    ;({ server, stub } = await startDataAssetServer())
    send = sender(server)
    await seedOrganisationAndPeople(server.db, stub)
  })

  beforeEach(async () => {
    await server.db.collection(collectionNames.keywords).deleteMany({})
    lines = captureStdout()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await stopDataAssetServer(server)
  })

  function findOrAdd(attributes, as = users.steward, data = {}) {
    return send({
      ...FIND_OR_ADD,
      url: ADDRESS,
      as,
      payload: keywordDocument(attributes, data)
    })
  }

  async function added(name, languageCode) {
    const response = await findOrAdd({
      name,
      ...(languageCode && { languageCode })
    })
    expect(response.statusCode).toBe(201)
    return bodyOf(response).data
  }

  function list(query = '', as = users.steward) {
    return send({ ...LIST, url: `${ADDRESS}${query}`, as })
  }

  describe('S14: Add a new Keyword', () => {
    test('adds it in English when no language is given: 201, with no Location header', async () => {
      const response = await findOrAdd({ name: '  Cattle  ' })

      expect(response.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(response, FIND_OR_ADD)
      expect(response.headers.location).toBeUndefined()
      expect(bodyOf(response)).toEqual({
        data: {
          type: 'keywords',
          id: expect.stringMatching(/^[\da-f-]{36}$/),
          attributes: { name: 'Cattle', languageCode: 'en' },
          meta: { systemCreatedDateTime: expect.any(String) }
        }
      })
    })

    test('Record a Keyword’s language: gwartheg in Welsh', async () => {
      const keyword = await added('gwartheg', 'cy')

      expect(keyword.attributes).toEqual({
        name: 'gwartheg',
        languageCode: 'cy'
      })
      const [stored] = await storedKeywords(server.db)
      expect(stored.languageCode).toBe('cy')
      expect(stored.systemCreatedByUserId).toBe(users.steward.oid)
    })

    test('sends one audit event and logs one line, with the keyword’s ID and the role, never its name', async () => {
      const keyword = await added('Example livestock')

      const [event] = auditEventsIn(lines)
      expect(event).toMatchObject({
        event: { action: 'keyword-added' },
        user: { id: users.steward.oid, roles: ['DATA_STEWARD'] },
        keyword: { id: keyword.id }
      })
      expect(logLinesIn(lines, 'Keyword added')).toEqual([
        expect.objectContaining({ keyword: { id: keyword.id } })
      ])
      expect(lines.join('\n')).not.toContain('Example livestock')
    })

    test('a catalogue administrator can add one, acting as a catalogue administrator', async () => {
      const response = await findOrAdd(
        { name: 'Example poultry' },
        users.administrator
      )

      expect(response.statusCode).toBe(201)
      expect(auditEventsIn(lines)[0].user.roles).toEqual([
        'CATALOGUE_ADMINISTRATOR'
      ])
    })
  })

  describe('S14: Reuse an existing Keyword, ignoring case', () => {
    test.each([['cattle'], ['CATTLE'], ['Cattle']])(
      '%j returns the existing "Cattle" with 200, keeping its name and language, and adds nothing',
      async (name) => {
        const existing = await added('Cattle')

        const response = await findOrAdd({ name, languageCode: 'cy' })

        expect(response.statusCode).toBe(200)
        await expectResponseToMatchOpenApi(response, FIND_OR_ADD)
        expect(bodyOf(response).data).toEqual(existing)
        expect(await storedKeywords(server.db)).toHaveLength(1)
        // Nothing was saved, so nothing is recorded
        expect(logLinesIn(lines, 'Keyword added')).toHaveLength(1)
      }
    )

    test('A6: 2 people adding the same new keyword at once both get the same keyword, added once', async () => {
      const responses = await Promise.all([
        findOrAdd({ name: 'Example goats' }, users.steward),
        findOrAdd({ name: 'example goats' }, users.otherSteward)
      ])

      expect(responses.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 201
      ])
      for (const response of responses) {
        await expectResponseToMatchOpenApi(response, FIND_OR_ADD)
      }
      const [first, second] = responses.map((response) => bodyOf(response))
      expect(first.data.id).toBe(second.data.id)
      expect(await storedKeywords(server.db)).toHaveLength(1)
    })
  })

  describe('a keyword that isn’t valid', () => {
    test('S14: Reject an unknown Language Code: 400 UNKNOWN_LANGUAGE, and nothing is saved', async () => {
      const response = await findOrAdd({ name: 'Example', languageCode: 'fr' })

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(response, FIND_OR_ADD)
      expect(bodyOf(response).errors).toEqual([
        expect.objectContaining({
          code: 'UNKNOWN_LANGUAGE',
          detail: 'The language is not recognised',
          source: { pointer: '/data/attributes/languageCode' }
        })
      ])
      expect(await storedKeywords(server.db)).toHaveLength(0)
    })

    test.each([
      ['empty', ''],
      ['a number', 7]
    ])(
      'a language that is %s gets 400 UNKNOWN_LANGUAGE once',
      async (_scenario, languageCode) => {
        const response = await findOrAdd({ name: 'Example', languageCode })

        expect(codesOf(response)).toEqual(['UNKNOWN_LANGUAGE'])
      }
    )

    test.each([
      ['missing', {}, 'REQUIRED'],
      ['blank', { name: '   ' }, 'REQUIRED'],
      ['over 200 characters', { name: 'x'.repeat(201) }, 'TOO_LONG']
    ])('a name that is %s gets 400 %s', async (_scenario, attributes, code) => {
      const response = await findOrAdd(attributes)

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(response, FIND_OR_ADD)
      expect(bodyOf(response).errors).toEqual([
        expect.objectContaining({ code, source: { pointer: NAME_POINTER } })
      ])
    })

    test('a body of another type gets 409 ID_MISMATCH', async () => {
      const response = await send({
        ...FIND_OR_ADD,
        url: ADDRESS,
        as: users.steward,
        payload: { data: { type: 'categories', attributes: { name: 'X' } } }
      })

      expect(response.statusCode).toBe(409)
      await expectResponseToMatchOpenApi(response, FIND_OR_ADD)
      expect(codesOf(response)).toEqual(['ID_MISMATCH'])
    })

    test('an id gets 403 READ_ONLY, because the service sets every ID', async () => {
      const response = await findOrAdd({ name: 'Example' }, users.steward, {
        id: '00000000-0000-4000-8000-000000000301'
      })

      expect(response.statusCode).toBe(403)
      await expectResponseToMatchOpenApi(response, FIND_OR_ADD)
      expect(codesOf(response)).toEqual(['READ_ONLY'])
      expect(await storedKeywords(server.db)).toHaveLength(0)
    })

    test('an unknown member gets 400 UNKNOWN_MEMBER', async () => {
      const response = await findOrAdd({ name: 'Example', colour: 'red' })

      expect(codesOf(response)).toEqual(['UNKNOWN_MEMBER'])
    })
  })

  describe('who can find or add a keyword', () => {
    test.each([
      ['a catalogue user', users.catalogueUser],
      ['a user with only the DataOwner role', users.dataOwnerOnly]
    ])('%s gets 403 FORBIDDEN, and nothing is saved', async (_who, as) => {
      const response = await findOrAdd({ name: 'Example' }, as)

      expect(response.statusCode).toBe(403)
      await expectResponseToMatchOpenApi(response, FIND_OR_ADD)
      expect(codesOf(response)).toEqual(['FORBIDDEN'])
      expect(await storedKeywords(server.db)).toHaveLength(0)
    })

    test('no token gets 401', async () => {
      const response = await findOrAdd({ name: 'Example' }, null)

      expect(response.statusCode).toBe(401)
      await expectResponseToMatchOpenApi(response, FIND_OR_ADD)
    })
  })

  describe('listing keywords', () => {
    beforeEach(async () => {
      for (const name of ['sheep', 'Cattle', 'calves']) {
        await added(name)
      }
    })

    test('lists them by name A to Z, ignoring case, 10 a page', async () => {
      const response = await list()

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, LIST)
      const body = bodyOf(response)
      expect(body.data.map(({ attributes }) => attributes.name)).toEqual([
        'calves',
        'Cattle',
        'sheep'
      ])
      expect(body.meta).toEqual({
        total: 3,
        page: { number: 1, size: 10, totalPages: 1 }
      })
    })

    test('S14: lists only the keywords whose name starts with filter[search], ignoring case, and its links keep it', async () => {
      const response = await list('?filter[search]=%20CA&page[size]=1')

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, LIST)
      const body = bodyOf(response)
      expect(body.data.map(({ attributes }) => attributes.name)).toEqual([
        'calves'
      ])
      expect(body.meta.total).toBe(2)
      expect(body.links.next).toBe(
        '/v1/keywords?filter%5Bsearch%5D=CA&page%5Bnumber%5D=2&page%5Bsize%5D=1'
      )
    })

    test.each([
      [
        'filter[search] over 200 characters',
        `?filter[search]=${'x'.repeat(201)}`
      ],
      ['an unknown query parameter', '?sort=name'],
      ['a page number that isn’t a whole number', '?page[number]=1.5']
    ])('%s gets 400 INVALID_QUERY_PARAMETER', async (_scenario, query) => {
      const response = await list(query)

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(response, LIST)
      expect(codesOf(response)).toEqual(['INVALID_QUERY_PARAMETER'])
    })

    test.each([
      ['a catalogue user', users.catalogueUser],
      ['a user with only the DataOwner role', users.dataOwnerOnly]
    ])('%s gets 403 FORBIDDEN', async (_who, as) => {
      const response = await list('', as)

      expect(response.statusCode).toBe(403)
      await expectResponseToMatchOpenApi(response, LIST)
    })

    test('a catalogue administrator can list them', async () => {
      const response = await list('', users.administrator)

      expect(response.statusCode).toBe(200)
    })
  })
})

describe('#keywords rate limit', () => {
  let server
  let send

  beforeAll(async () => {
    ;({ server } = await startDataAssetServer({
      RATE_LIMIT_KEYWORDS_PER_MINUTE: '2'
    }))
    send = sender(server)
  })

  afterAll(async () => {
    await stopDataAssetServer(server)
  })

  test('A8: finding or adding keywords has its own per-user limit: over it, 429 TOO_MANY_REQUESTS with Retry-After', async () => {
    captureStdout()
    const statuses = []
    let refused

    for (const name of ['Example one', 'Example two', 'Example three']) {
      refused = await send({
        ...FIND_OR_ADD,
        url: ADDRESS,
        as: users.steward,
        payload: keywordDocument({ name })
      })
      statuses.push(refused.statusCode)
    }

    expect(statuses).toEqual([201, 201, 429])
    await expectResponseToMatchOpenApi(refused, FIND_OR_ADD)
    expect(refused.headers['retry-after']).toMatch(/^\d+$/)
    vi.restoreAllMocks()
  })
})
