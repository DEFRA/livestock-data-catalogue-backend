import {
  LIST_ADDRESS,
  insertDataAssets,
  resetDataAssets,
  seedOrganisationAndPeople,
  sender,
  startDataAssetServer,
  stopDataAssetServer,
  users
} from '#test/helpers/data-assets.js'
import {
  governanceCatalogue,
  identifiers,
  insertGovernanceRecords,
  newCustodianDocument,
  operations
} from '#test/helpers/governance.js'
import { expectResponseToMatchOpenApi } from '#test/helpers/openapi.js'

vi.mock('@defra/hapi-auth-oidc', async () =>
  (await import('#test/helpers/web-identity.js')).hapiAuthOidcStandIn()
)

const HALF_A_MINUTE_SECONDS = 30

describe('#data assets: governance changes are rate-limited', () => {
  let server
  let send
  let seeded

  beforeAll(async () => {
    let stub
    ;({ server, stub } = await startDataAssetServer({
      RATE_LIMIT_CHANGES_PER_MINUTE: '1'
    }))
    send = sender(server)
    const { organisationId, personIds } = await seedOrganisationAndPeople(
      server.db,
      stub
    )
    const records = await insertGovernanceRecords(server.db)
    seeded = { organisationId, personIds, records }
    await resetDataAssets(server.db)
    await insertDataAssets(server.db, ...governanceCatalogue(seeded))
  })

  beforeEach(() => {
    const now = new Date()
    now.setUTCSeconds(HALF_A_MINUTE_SECONDS, 0)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  afterAll(async () => {
    await stopDataAssetServer(server)
  })

  test('a second change in the minute gets 429 TOO_MANY_REQUESTS, before its revision is checked', async () => {
    const add = () =>
      send({
        ...operations.addCustodian,
        url: `${LIST_ADDRESS}/${identifiers.draft}/custodians`,
        as: users.administrator,
        payload: newCustodianDocument({
          organisationId: seeded.organisationId
        }),
        headers: { 'if-match': '"1"' }
      })

    const first = await add()
    const second = await add()

    expect(first.statusCode).toBe(201)
    expect(second.statusCode).toBe(429)
    expect(second.headers['retry-after']).toBeDefined()
    expect(JSON.parse(second.payload).errors[0].code).toBe('TOO_MANY_REQUESTS')
    await expectResponseToMatchOpenApi(second, operations.addCustodian)
  })
})
