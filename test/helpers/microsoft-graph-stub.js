// A stand-in for Microsoft Entra ID's token endpoint and Microsoft Graph,
// served through the fetch mock, so route tests never reach the network
// (BD12). Every person in it is made up.
import {
  JWKS_URI,
  TENANT_ID,
  testSigningKeys
} from '#test/helpers/access-tokens.js'

export const TOKEN_ENDPOINT = `https://login.microsoftonline.com/${TENANT_ID}/oauth2/v2.0/token`
export const GRAPH_BASE_URL = 'https://graph.microsoft.com/v1.0'

const SEARCH_CLAUSE = /"displayName:([^"]*)"/g
const OBJECT_ID_IN_PATH = /^\/v1\.0\/users\/([^/?]+)$/
const OBJECT_ID_IN_FILTER = /'([^']+)'/g

function json(body, init = {}) {
  return {
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ...init
  }
}

function userIdOf(accessToken) {
  const [, payload] = accessToken.split('.')
  return JSON.parse(Buffer.from(payload, 'base64url').toString()).oid
}

function nameMatches(displayName, words) {
  const nameWords = (displayName ?? '').toLowerCase().split(' ')
  return words.every((word) =>
    nameWords.some((nameWord) => nameWord.startsWith(word.toLowerCase()))
  )
}

/**
 * Starts the stand-in. `users` is the made-up directory, by Entra Object
 * ID, which a test can change. `graph` and `tokenEndpoint` say how each
 * answers: `'ok'`, or a function from the request to a response, such as
 * one that never answers. Every call to each is recorded.
 */
export async function serveEntraAndGraph() {
  const { publicJwk } = await testSigningKeys()
  let issued = 0

  const stub = {
    users: new Map(),
    graph: 'ok',
    tokenEndpoint: 'ok',
    // Each Graph token issued, with the Entra Object ID of the user it was
    // issued for
    graphTokens: new Map(),
    exchanges: [],
    graphCalls: [],

    addUser(id, displayName, mail = null) {
      stub.users.set(id, { id, displayName, mail })
    },

    reset() {
      stub.users.clear()
      stub.graph = 'ok'
      stub.tokenEndpoint = 'ok'
      stub.exchanges.length = 0
      stub.graphCalls.length = 0
    },

    // The users each Graph call was made for, from its token
    graphCallers() {
      return stub.graphCalls.map(({ authorization }) =>
        stub.graphTokens.get(authorization?.replace(/^Bearer /, ''))
      )
    }
  }

  async function exchange(request) {
    const form = new URLSearchParams(await request.clone().text())
    stub.exchanges.push(Object.fromEntries(form))

    if (stub.tokenEndpoint !== 'ok') {
      return stub.tokenEndpoint(request)
    }

    issued += 1
    const graphToken = `graph-token-${issued}`
    stub.graphTokens.set(graphToken, userIdOf(form.get('assertion')))
    return json({
      token_type: 'Bearer',
      expires_in: 3600,
      access_token: graphToken
    })
  }

  function oneUser(id) {
    const user = stub.users.get(id)
    return user
      ? json(user)
      : json({ error: { code: 'Request_ResourceNotFound' } }, { status: 404 })
  }

  function listOfUsers(url) {
    const filter = url.searchParams.get('$filter')
    if (filter) {
      const ids = [...filter.matchAll(OBJECT_ID_IN_FILTER)].map(([, id]) => id)
      return json({
        value: ids
          .filter((id) => stub.users.has(id))
          .map((id) => stub.users.get(id))
      })
    }

    const words = [
      ...(url.searchParams.get('$search') ?? '').matchAll(SEARCH_CLAUSE)
    ].map(([, word]) => word)
    const top = Number(url.searchParams.get('$top'))
    const found = [...stub.users.values()].filter(({ displayName }) =>
      nameMatches(displayName, words)
    )
    return json({ value: found.slice(0, top) })
  }

  function answerGraph(request) {
    stub.graphCalls.push({
      url: request.url,
      authorization: request.headers.get('authorization'),
      consistencyLevel: request.headers.get('consistencylevel')
    })

    if (stub.graph !== 'ok') {
      return stub.graph(request)
    }

    const url = new URL(request.url)
    const [, id] = OBJECT_ID_IN_PATH.exec(url.pathname) ?? []
    return id ? oneUser(decodeURIComponent(id)) : listOfUsers(url)
  }

  globalThis.fetchMock.mockResponse((request) => {
    if (request.url === JWKS_URI) {
      return json({ keys: [publicJwk] })
    }
    if (request.url === TOKEN_ENDPOINT) {
      return exchange(request)
    }
    if (request.url.startsWith(`${GRAPH_BASE_URL}/`)) {
      return answerGraph(request)
    }
    return { status: 404, body: '' }
  })

  return stub
}

/** An answer that never comes, so the caller's timeout runs out. */
export function never() {
  return new Promise(() => {})
}
