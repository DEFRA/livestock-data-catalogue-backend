import { everyone, roles } from '#/common/constants/roles.js'

function routeWith(path, options) {
  return {
    method: 'GET',
    path,
    options,
    handler: () => ({ meta: { ok: true } })
  }
}

async function createServerWith(routes) {
  const { createServer } = await import('#/server.js')
  const server = await createServer()
  server.route(routes)
  return server
}

describe('#start-up checks on routes', () => {
  let server

  afterEach(async () => {
    await server?.stop({ timeout: 0 })
  })

  test('start the service when the only open route is the health check', async () => {
    server = await createServerWith([])

    await expect(server.initialize()).resolves.toBeUndefined()
  })

  test.each([
    ['the everyone marker', { auth: { access: { scope: everyone } } }],
    ['one role', { auth: { access: { scope: [roles.administrator] } } }],
    [
      'a role that is required',
      { auth: { access: { scope: [`+${roles.dataSteward}`] } } }
    ],
    [
      'a role with a forbidden role',
      {
        auth: {
          access: { scope: [roles.catalogueUser, `!${roles.dataOwner}`] }
        }
      }
    ]
  ])('start the service with a route that names %s', async (_name, options) => {
    server = await createServerWith([routeWith('/test-only/route', options)])

    await expect(server.initialize()).resolves.toBeUndefined()
  })

  test.each([
    ['needs no token', { auth: false }, 'needs no token'],
    ['has auth mode try', { auth: { mode: 'try' } }, 'auth mode is try'],
    [
      'has auth mode optional',
      { auth: { mode: 'optional', access: { scope: everyone } } },
      'auth mode is optional'
    ],
    ['names no role', undefined, 'names no catalogue role'],
    [
      'only forbids roles',
      { auth: { access: { scope: [`!${roles.dataOwner}`] } } },
      'names no catalogue role'
    ],
    [
      'admits only the DataOwner role',
      { auth: { access: { scope: [roles.dataOwner] } } },
      'names no catalogue role'
    ],
    [
      'admits a catalogue role or anyone signed in',
      { auth: { access: [{ scope: everyone }, { entity: 'user' }] } },
      'names no catalogue role'
    ]
  ])(
    'refuse to start the service with a route that %s',
    async (_name, options, problem) => {
      server = await createServerWith([routeWith('/test-only/route', options)])

      await expect(server.initialize()).rejects.toThrow(
        `Every route except GET /health must need a token and name its catalogue roles or use the "everyone" marker: GET /test-only/route (${problem})`
      )
    }
  )

  test('name every route that is not protected', async () => {
    server = await createServerWith([
      routeWith('/test-only/open', { auth: false }),
      { ...routeWith('/health', { auth: false }), method: 'POST' }
    ])

    await expect(server.initialize()).rejects.toThrow(
      ': GET /test-only/open (needs no token), POST /health (needs no token)'
    )
  })
})
