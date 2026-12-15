import {
  DirectoryUnavailableError,
  directoryFailures
} from '#/clients/directory-failures.js'
import {
  createMicrosoftGraphClient,
  directorySearchExpression
} from '#/clients/microsoft-graph.js'

const BASE_URL = 'https://graph.microsoft.com/v1.0'
const SELECT = '$select=id%2CdisplayName%2Cmail'

const ownerId = '00000000-0000-4000-8000-0000000000a1'
const stewardId = '00000000-0000-4000-8000-0000000000a2'

const firstCaller = Object.freeze({
  userId: '00000000-0000-4000-8000-000000000001',
  accessToken: 'first.access.token'
})
const secondCaller = Object.freeze({
  userId: '00000000-0000-4000-8000-000000000002',
  accessToken: 'second.access.token'
})

function json(body, init = {}) {
  return {
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ...init
  }
}

const owner = {
  id: ownerId,
  displayName: 'Example Owner',
  mail: 'example.owner@example.gov.uk'
}
const steward = {
  id: stewardId,
  displayName: 'Example Steward',
  mail: null
}

describe('#directorySearchExpression', () => {
  test('finds names with a word starting with each search word', () => {
    expect(directorySearchExpression(['ex', 'own'])).toBe(
      '"displayName:ex" AND "displayName:own"'
    )
  })

  test('keeps apostrophes, hyphens, full stops and letters with accents inside the quotes', () => {
    expect(directorySearchExpression(["o'brien-é", 'j.'])).toBe(
      '"displayName:o\'brien-é" AND "displayName:j."'
    )
  })

  test('uses at most 10 words', () => {
    const words = Array.from({ length: 12 }, (_, index) => `w${index}`)

    expect(directorySearchExpression(words).split(' AND ')).toHaveLength(10)
  })

  test.each([
    ['no words', []],
    ['words that are not a list', 'ex'],
    ['a double quote', ['ex"']],
    ['a backslash', ['ex\\']],
    ['a space inside a word', ['ex own']],
    ['an OData operator character', ['ex)']],
    ['an empty word', ['']],
    ['a word over 100 characters', ['e'.repeat(101)]],
    ['a word that is not text', [42]]
  ])('refuses %s', (_scenario, words) => {
    expect(() => directorySearchExpression(words)).toThrow(TypeError)
  })
})

describe('#createMicrosoftGraphClient', () => {
  let time
  let graphTokenFor
  let forgetGraphToken

  function graphClient(settings = {}) {
    return createMicrosoftGraphClient({
      baseUrl: BASE_URL,
      timeoutMilliseconds: 1000,
      graphTokenFor,
      forgetGraphToken,
      now: () => time,
      ...settings
    })
  }

  function requests() {
    return globalThis.fetchMock.requests()
  }

  beforeEach(() => {
    time = 1_000_000
    graphTokenFor = vi.fn(async ({ userId }) => `graph-token-for-${userId}`)
    forgetGraphToken = vi.fn()
  })

  afterEach(() => {
    globalThis.fetchMock.resetMocks()
  })

  describe('reading one user', () => {
    test("reads only the user's ID, name and email address, with the caller's own Graph token", async () => {
      globalThis.fetchMock.mockResponse(
        json({ ...owner, jobTitle: 'Kept out' })
      )

      const user = await graphClient().findUser(firstCaller, ownerId)

      expect(user).toEqual({
        id: ownerId,
        name: 'Example Owner',
        emailAddress: 'example.owner@example.gov.uk'
      })
      const [request] = requests()
      expect(request.url).toBe(`${BASE_URL}/users/${ownerId}?${SELECT}`)
      expect(request.method).toBe('GET')
      expect(request.redirect).toBe('error')
      expect(request.headers.get('authorization')).toBe(
        `Bearer graph-token-for-${firstCaller.userId}`
      )
      expect(request.headers.get('consistencylevel')).toBeNull()
      expect(graphTokenFor).toHaveBeenCalledWith(firstCaller)
    })

    test('gives null for a person who has left, whom Entra ID no longer knows', async () => {
      globalThis.fetchMock.mockResponse({ status: 404, body: '{}' })

      await expect(
        graphClient().findUser(firstCaller, ownerId)
      ).resolves.toBeNull()
    })

    test('gives no email address when Entra ID has none, and lower-cases the ID', async () => {
      globalThis.fetchMock.mockResponse(
        json({ id: ownerId.toUpperCase(), displayName: 'Example', mail: '' })
      )

      await expect(
        graphClient().findUser(firstCaller, ownerId)
      ).resolves.toEqual({ id: ownerId, name: 'Example', emailAddress: null })
    })

    test('gives no name when Entra ID has none', async () => {
      globalThis.fetchMock.mockResponse(
        json({ id: ownerId, displayName: null })
      )

      await expect(
        graphClient().findUser(firstCaller, ownerId)
      ).resolves.toEqual({ id: ownerId, name: null, emailAddress: null })
    })

    test.each([
      ['an upper-case GUID', ownerId.toUpperCase()],
      ['a path', `${ownerId}/manager`],
      ['a query', `${ownerId}?$select=*`],
      ['text that is not a GUID', 'someone']
    ])(
      'refuses %s as an Entra Object ID, without calling Graph',
      async (_scenario, entraObjectId) => {
        await expect(
          graphClient().findUser(firstCaller, entraObjectId)
        ).rejects.toThrow(TypeError)
        expect(requests()).toHaveLength(0)
      }
    )
  })

  describe('reading several users', () => {
    test('asks for up to 15 users by ID, with only their IDs, names and email addresses', async () => {
      globalThis.fetchMock.mockResponse(json({ value: [owner, steward] }))

      const users = await graphClient().findUsers(firstCaller, [
        ownerId,
        stewardId
      ])

      expect(users).toEqual([
        {
          id: ownerId,
          name: 'Example Owner',
          emailAddress: 'example.owner@example.gov.uk'
        },
        { id: stewardId, name: 'Example Steward', emailAddress: null }
      ])
      const url = new URL(requests()[0].url)
      expect(url.origin + url.pathname).toBe(`${BASE_URL}/users`)
      expect(url.searchParams.get('$filter')).toBe(
        `id in ('${ownerId}','${stewardId}')`
      )
      expect(url.searchParams.get('$select')).toBe('id,displayName,mail')
    })

    test.each([
      ['no IDs', []],
      [
        '16 IDs',
        Array.from(
          { length: 16 },
          (_, index) =>
            `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
        )
      ],
      ['an ID with a quote', [`${ownerId}') or (1 eq 1`]],
      ['IDs that are not a list', ownerId]
    ])('refuses %s without calling Graph', async (_scenario, ids) => {
      await expect(graphClient().findUsers(firstCaller, ids)).rejects.toThrow(
        TypeError
      )
      expect(requests()).toHaveLength(0)
    })
  })

  describe('searching', () => {
    test('searches display names with eventual consistency, as $search needs', async () => {
      globalThis.fetchMock.mockResponse(json({ value: [owner] }))

      const result = await graphClient().searchUsers(firstCaller, ['ex'], {
        pageSize: 25,
        maxPages: 1
      })

      expect(result).toEqual({
        users: [
          {
            id: ownerId,
            name: 'Example Owner',
            emailAddress: 'example.owner@example.gov.uk'
          }
        ],
        complete: true
      })
      const [request] = requests()
      const url = new URL(request.url)
      expect(url.searchParams.get('$search')).toBe('"displayName:ex"')
      expect(url.searchParams.get('$top')).toBe('25')
      expect(request.headers.get('consistencylevel')).toBe('eventual')
    })

    test("follows Graph's next-page links on Graph, up to the most pages", async () => {
      const secondPage = `${BASE_URL}/users?$search=%22displayName%3Aex%22&$skiptoken=page2`
      const thirdPage = `${BASE_URL}/users?$search=%22displayName%3Aex%22&$skiptoken=page3`
      globalThis.fetchMock
        .mockResponseOnce(
          json({ value: [owner], '@odata.nextLink': secondPage })
        )
        .mockResponseOnce(
          json({ value: [steward], '@odata.nextLink': thirdPage })
        )

      const result = await graphClient().searchUsers(firstCaller, ['ex'], {
        pageSize: 999,
        maxPages: 2
      })

      expect(result.users.map(({ id }) => id)).toEqual([ownerId, stewardId])
      expect(result.complete).toBe(false)
      expect(requests().map(({ url }) => url)).toEqual([
        expect.stringContaining(`${BASE_URL}/users?`),
        secondPage
      ])
    })

    test('stops following pages, failing as a timeout, when they take more than twice one call’s timeout together', async () => {
      let page = 0
      globalThis.fetchMock.mockResponse(
        () =>
          new Promise((resolve) => {
            page += 1
            setTimeout(
              () =>
                resolve(
                  json({
                    value: [owner],
                    '@odata.nextLink': `${BASE_URL}/users?$skiptoken=${page}`
                  })
                ),
              20
            )
          })
      )

      await expect(
        graphClient({ timeoutMilliseconds: 200 }).searchUsers(
          firstCaller,
          ['ex'],
          { pageSize: 999, maxPages: 50 }
        )
      ).rejects.toMatchObject({ code: directoryFailures.graphTimedOut })
      expect(page).toBeGreaterThan(1)
      expect(page).toBeLessThan(50)
    })

    test.each([
      ['another host', 'https://graph.example.com/v1.0/users?$skiptoken=2'],
      [
        'a look-alike host',
        'https://graph.microsoft.com.example.com/v1.0/users?$skiptoken=2'
      ],
      ['plain HTTP', 'http://graph.microsoft.com/v1.0/users?$skiptoken=2'],
      ['another version', 'https://graph.microsoft.com/beta/users']
    ])(
      'refuses a next-page link to %s, without asking for or sending the token',
      async (_scenario, nextLink) => {
        globalThis.fetchMock.mockResponseOnce(
          json({ value: [owner], '@odata.nextLink': nextLink })
        )

        await expect(
          graphClient().searchUsers(firstCaller, ['ex'], {
            pageSize: 999,
            maxPages: 5
          })
        ).rejects.toMatchObject({
          name: 'DirectoryUnavailableError',
          code: directoryFailures.graphAddressRefused
        })
        expect(requests()).toHaveLength(1)
        expect(graphTokenFor).toHaveBeenCalledTimes(1)
      }
    )
  })

  test("uses each caller's own Graph token, never another's", async () => {
    globalThis.fetchMock.mockResponse(json(owner))
    const graph = graphClient()

    await graph.findUser(firstCaller, ownerId)
    await graph.findUser(secondCaller, ownerId)

    expect(
      requests().map((request) => request.headers.get('authorization'))
    ).toEqual([
      `Bearer graph-token-for-${firstCaller.userId}`,
      `Bearer graph-token-for-${secondCaller.userId}`
    ])
  })

  describe('throttling', () => {
    test('stops calling Graph for a user for the Retry-After it gives with a 429, then calls it again, without holding back other users', async () => {
      globalThis.fetchMock.mockResponseOnce({
        status: 429,
        headers: { 'retry-after': '30' },
        body: ''
      })
      const graph = graphClient()

      await expect(graph.findUser(firstCaller, ownerId)).rejects.toMatchObject({
        code: directoryFailures.graphThrottled,
        status: 429
      })

      time += 29_999
      await expect(graph.findUser(firstCaller, ownerId)).rejects.toMatchObject({
        code: directoryFailures.graphThrottled
      })
      expect(requests()).toHaveLength(1)

      globalThis.fetchMock.mockResponseOnce(json(owner))
      await expect(
        graph.findUser(secondCaller, ownerId)
      ).resolves.toMatchObject({ id: ownerId })
      expect(requests()).toHaveLength(2)
      globalThis.fetchMock.resetMocks()

      time += 1
      globalThis.fetchMock.mockResponseOnce(json(owner))
      await expect(graph.findUser(firstCaller, ownerId)).resolves.toMatchObject(
        { id: ownerId }
      )
      expect(requests()).toHaveLength(1)
    })

    test.each([
      ['no Retry-After', undefined, 10_000],
      ['a Retry-After that is not a time', 'soon', 10_000],
      ['an empty Retry-After', ' ', 10_000],
      ['a Retry-After of 0', '0', 1000],
      ['a Retry-After over 5 minutes', '86400', 300_000],
      [
        'a Retry-After date',
        new Date(1_000_000 + 20_000).toUTCString(),
        20_000
      ],
      ['a Retry-After date in the past', new Date(0).toUTCString(), 1000]
    ])(
      'waits a sensible time after a 429 with %s',
      async (_scenario, retryAfter, waitMilliseconds) => {
        globalThis.fetchMock.mockResponseOnce({
          status: 429,
          headers:
            retryAfter === undefined ? {} : { 'retry-after': retryAfter },
          body: ''
        })
        const graph = graphClient()
        await graph.findUser(firstCaller, ownerId).catch(() => {})

        time += waitMilliseconds - 1
        await graph.findUser(firstCaller, ownerId).catch(() => {})
        expect(requests()).toHaveLength(1)

        time += 1
        globalThis.fetchMock.mockResponseOnce(json(owner))
        await graph.findUser(firstCaller, ownerId)
        expect(requests()).toHaveLength(2)
      }
    )
  })

  describe('failures', () => {
    test('fails when Graph takes too long', async () => {
      globalThis.fetchMock.mockResponse(() => new Promise(() => {}))

      await expect(
        graphClient({ timeoutMilliseconds: 10 }).findUser(firstCaller, ownerId)
      ).rejects.toMatchObject({ code: directoryFailures.graphTimedOut })
    })

    test('fails when the body of an answer takes too long', async () => {
      globalThis.fetchMock.mockResponse(
        () => new Response(new ReadableStream({ start() {} }))
      )

      await expect(
        graphClient({ timeoutMilliseconds: 20 }).findUser(firstCaller, ownerId)
      ).rejects.toMatchObject({ code: directoryFailures.graphTimedOut })
    })

    test("fails when Graph can't be reached, keeping the network error", async () => {
      const networkError = Object.assign(new TypeError('fetch failed'), {
        cause: { code: 'ENOTFOUND' }
      })
      globalThis.fetchMock.mockReject(networkError)

      await expect(
        graphClient().findUser(firstCaller, ownerId)
      ).rejects.toMatchObject({
        code: directoryFailures.graphUnreachable,
        cause: networkError
      })
    })

    test.each([403, 500, 503])(
      'fails when Graph answers %s',
      async (status) => {
        globalThis.fetchMock.mockResponse({ status, body: '' })

        await expect(
          graphClient().findUser(firstCaller, ownerId)
        ).rejects.toMatchObject({
          code: directoryFailures.graphRefused,
          status
        })
        expect(forgetGraphToken).not.toHaveBeenCalled()
      }
    )

    test("forgets the caller's Graph token when Graph refuses it", async () => {
      globalThis.fetchMock.mockResponse({ status: 401, body: '' })

      await expect(
        graphClient().findUser(firstCaller, ownerId)
      ).rejects.toMatchObject({
        code: directoryFailures.graphRefused,
        status: 401
      })
      expect(forgetGraphToken).toHaveBeenCalledWith(firstCaller)
    })

    test("still forgets the caller's Graph token when the refusal's body can't be discarded", async () => {
      globalThis.fetchMock.mockResponse(() => {
        const response = new Response(new ReadableStream(), { status: 401 })
        response.body.getReader()
        return response
      })

      await expect(
        graphClient().findUser(firstCaller, ownerId)
      ).rejects.toMatchObject({
        code: directoryFailures.graphRefused,
        status: 401
      })
      expect(forgetGraphToken).toHaveBeenCalledWith(firstCaller)
    })

    test('fails when a list of users is answered with 404', async () => {
      globalThis.fetchMock.mockResponse({ status: 404, body: '' })

      await expect(
        graphClient().findUsers(firstCaller, [ownerId])
      ).rejects.toMatchObject({
        code: directoryFailures.graphRefused,
        status: 404
      })
    })

    test.each([
      ['is not JSON', 'not json'],
      ['has a user with no ID', JSON.stringify({ displayName: 'Example' })],
      ['has an ID that is not a GUID', JSON.stringify({ id: 'someone' })],
      [
        'has a name over 256 characters',
        JSON.stringify({ id: ownerId, displayName: 'e'.repeat(257) })
      ]
    ])('fails when a user %s', async (_scenario, body) => {
      globalThis.fetchMock.mockResponse({ status: 200, body })

      await expect(
        graphClient().findUser(firstCaller, ownerId)
      ).rejects.toMatchObject({ code: directoryFailures.graphResponseInvalid })
    })

    test('fails when a list has no users', async () => {
      globalThis.fetchMock.mockResponse(json({ items: [] }))

      await expect(
        graphClient().findUsers(firstCaller, [ownerId])
      ).rejects.toMatchObject({ code: directoryFailures.graphResponseInvalid })
    })

    test("fails without calling Graph when the caller's Graph token can't be got", async () => {
      graphTokenFor.mockRejectedValue(
        new DirectoryUnavailableError(directoryFailures.tokenExchangeTimedOut)
      )

      await expect(
        graphClient().findUser(firstCaller, ownerId)
      ).rejects.toMatchObject({ code: directoryFailures.tokenExchangeTimedOut })
      expect(requests()).toHaveLength(0)
    })
  })
})
