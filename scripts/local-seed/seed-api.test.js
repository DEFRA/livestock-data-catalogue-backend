import { roles } from '#/common/constants/roles.js'
import { collectionNames } from '#/database/collection-names.js'
import { idToText } from '#/repositories/ids.js'
import {
  CREATE,
  LIST_ADDRESS,
  sender,
  startDataAssetServer,
  stopDataAssetServer
} from '#test/helpers/data-assets.js'
import { expectResponseToMatchOpenApi } from '#test/helpers/openapi.js'

import { seedLocalCatalogue, seedOutcomes } from './seed.js'

vi.mock('@defra/hapi-auth-oidc', async () =>
  (await import('#test/helpers/web-identity.js')).hapiAuthOidcStandIn()
)

const LIST = Object.freeze({ method: 'GET', path: LIST_ADDRESS })

// A seeded, made-up person: a Data Steward of DA11111, DA11112, DA11117
// and DA11118 (see data/README.md)
const SEEDED_STEWARD = Object.freeze({
  oid: '00000000-0000-4000-8000-000000000002',
  roles: [roles.dataSteward]
})
const CATALOGUE_USER = Object.freeze({
  oid: '00000000-0000-4000-8000-0000000000c1',
  roles: [roles.catalogueUser]
})

function bodyOf(response) {
  return JSON.parse(response.payload)
}

describe('#the API after seeding a local catalogue', () => {
  let server
  let send

  beforeAll(async () => {
    let stub
    ;({ server, stub } = await startDataAssetServer())
    send = sender(server)
    stub.addUser(
      SEEDED_STEWARD.oid,
      'Example Steward',
      'steward@example.gov.uk'
    )

    const result = await seedLocalCatalogue({
      client: server.mongoClient,
      db: server.db,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      now: new Date()
    })
    expect(result.outcome).toBe(seedOutcomes.seeded)
  })

  afterAll(async () => {
    await stopDataAssetServer(server)
  })

  test('A catalogue user sees the 12 Published and Deprecated data assets, A to Z', async () => {
    const response = await send({
      ...LIST,
      url: LIST_ADDRESS,
      as: CATALOGUE_USER
    })

    expect(response.statusCode).toBe(200)
    await expectResponseToMatchOpenApi(response, LIST)
    const { data, meta } = bodyOf(response)
    expect(meta.total).toBe(12)
    expect(data.map(({ id }) => id)).not.toContain('DA11112')
    expect(data[0].attributes.titleName).toBe('Animal Deaths')
  })

  test('A data asset created through the API after seeding gets DA1111G', async () => {
    const organisation = await server.db
      .collection(collectionNames.organisations)
      .findOne({ name: 'Example Animal Health Agency' })

    const response = await send({
      ...CREATE,
      url: LIST_ADDRESS,
      as: SEEDED_STEWARD,
      payload: {
        data: {
          type: 'dataAssets',
          attributes: {
            titleName: 'Example Animal Births',
            description: 'Made-up births of cattle on example holdings'
          },
          relationships: {
            organisation: {
              data: { type: 'organisations', id: idToText(organisation._id) }
            }
          }
        }
      }
    })

    expect(response.statusCode).toBe(201)
    await expectResponseToMatchOpenApi(response, CREATE)
    expect(bodyOf(response).data.id).toBe('DA1111G')
  })
})
