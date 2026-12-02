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

const ADDRESS = '/v1/information-assets'
const LIST = Object.freeze({ method: 'GET', path: ADDRESS })
const CREATE = Object.freeze({ method: 'POST', path: ADDRESS })
const NAME = 'Example Livestock Movement Records'
const RETENTION = 'Kept for 7 years after the movement, then deleted'

function bodyOf(response) {
  return JSON.parse(response.payload)
}

function codesOf(response) {
  return bodyOf(response).errors.map(({ code }) => code)
}

function informationAssetDocument({
  attributes = { name: NAME, retentionPeriodDescription: RETENTION },
  classification = 'OFFICIAL',
  data = {}
} = {}) {
  return {
    data: {
      type: 'informationAssets',
      attributes,
      relationships: {
        securityClassification: {
          data: { type: 'securityClassifications', id: classification }
        }
      },
      ...data
    }
  }
}

describe('#information assets', () => {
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
    await server.db.collection(collectionNames.informationAssets).deleteMany({})
    lines = captureStdout()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await stopDataAssetServer(server)
  })

  function create(payload = informationAssetDocument(), as = users.steward) {
    return send({ ...CREATE, url: ADDRESS, as, payload })
  }

  function stored() {
    return server.db
      .collection(collectionNames.informationAssets)
      .find({})
      .toArray()
  }

  describe('S25: Record an Information Asset', () => {
    test('a data steward adds one with its name, security classification and retention period: 201, with no Location header', async () => {
      const response = await create()

      expect(response.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(response.headers.location).toBeUndefined()
      expect(bodyOf(response)).toEqual({
        data: {
          type: 'informationAssets',
          id: expect.stringMatching(/^[\da-f-]{36}$/),
          attributes: { name: NAME, retentionPeriodDescription: RETENTION },
          relationships: {
            securityClassification: {
              data: { type: 'securityClassifications', id: 'OFFICIAL' }
            }
          },
          meta: {
            systemCreatedDateTime: expect.any(String),
            systemUpdatedDateTime: expect.any(String),
            systemRevisionNumber: 1
          }
        }
      })
      const [document] = await stored()
      expect(document.systemCreatedByUserId).toBe(users.steward.oid)
    })

    test('sends one audit event and logs one line, with its ID and the role, never its name', async () => {
      const { data } = bodyOf(await create())

      expect(auditEventsIn(lines)).toEqual([
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'information-asset-added'
          }),
          user: { id: users.steward.oid, roles: ['DATA_STEWARD'] },
          informationAsset: { id: data.id }
        })
      ])
      expect(logLinesIn(lines, 'Information asset added')).toHaveLength(1)
      expect(lines.join('\n')).not.toContain(NAME)
    })

    test('a catalogue administrator can add one', async () => {
      const response = await create(
        informationAssetDocument(),
        users.administrator
      )

      expect(response.statusCode).toBe(201)
    })

    test('S25: Information Asset names are unique, ignoring case: 409 NAME_IN_USE', async () => {
      await create()

      const response = await create(
        informationAssetDocument({
          attributes: {
            name: NAME.toUpperCase(),
            retentionPeriodDescription: RETENTION
          }
        })
      )

      expect(response.statusCode).toBe(409)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(bodyOf(response).errors).toEqual([
        expect.objectContaining({
          code: 'NAME_IN_USE',
          source: { pointer: '/data/attributes/name' }
        })
      ])
      expect(await stored()).toHaveLength(1)
    })

    test('S25: Reject an unknown Security Classification: 404 UNKNOWN_CODE, in the story’s words', async () => {
      const response = await create(
        informationAssetDocument({ classification: 'SECRETIVE' })
      )

      expect(response.statusCode).toBe(404)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(bodyOf(response).errors).toEqual([
        expect.objectContaining({
          code: 'UNKNOWN_CODE',
          detail: '"SECRETIVE" is not a recognised Security Classification',
          source: { pointer: '/data/relationships/securityClassification' }
        })
      ])
      expect(await stored()).toHaveLength(0)
    })

    test('reports every missing or too long member at once', async () => {
      const response = await send({
        ...CREATE,
        url: ADDRESS,
        as: users.steward,
        payload: {
          data: {
            type: 'informationAssets',
            attributes: { name: 'x'.repeat(201) },
            relationships: {}
          }
        }
      })

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(
        bodyOf(response).errors.map(({ code, source }) => [
          code,
          source.pointer
        ])
      ).toEqual([
        ['TOO_LONG', '/data/attributes/name'],
        ['REQUIRED', '/data/attributes/retentionPeriodDescription'],
        ['REQUIRED', '/data/relationships/securityClassification']
      ])
    })

    test('a body of another type gets 409 ID_MISMATCH, and an id 403 READ_ONLY', async () => {
      const otherType = await create({
        data: { ...informationAssetDocument().data, type: 'keywords' }
      })
      const withId = await create(
        informationAssetDocument({
          data: { id: '00000000-0000-4000-8000-000000000401' }
        })
      )

      expect(otherType.statusCode).toBe(409)
      await expectResponseToMatchOpenApi(otherType, CREATE)
      expect(codesOf(otherType)).toEqual(['ID_MISMATCH'])
      expect(withId.statusCode).toBe(403)
      await expectResponseToMatchOpenApi(withId, CREATE)
      expect(codesOf(withId)).toEqual(['READ_ONLY'])
      expect(await stored()).toHaveLength(0)
    })

    test.each([
      ['a catalogue user', users.catalogueUser],
      ['a user with only the DataOwner role', users.dataOwnerOnly]
    ])('%s gets 403 FORBIDDEN', async (_who, as) => {
      const response = await create(informationAssetDocument(), as)

      expect(response.statusCode).toBe(403)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(await stored()).toHaveLength(0)
    })
  })

  describe('listing information assets', () => {
    test('lists them by name A to Z, ignoring case, 10 a page', async () => {
      for (const name of ['Example b records', 'example A records']) {
        await create(
          informationAssetDocument({
            attributes: { name, retentionPeriodDescription: RETENTION }
          })
        )
      }

      const response = await send({ ...LIST, url: ADDRESS, as: users.steward })

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, LIST)
      const body = bodyOf(response)
      expect(body.data.map(({ attributes }) => attributes.name)).toEqual([
        'example A records',
        'Example b records'
      ])
      expect(body.meta.total).toBe(2)
    })

    test('an unknown query parameter gets 400 INVALID_QUERY_PARAMETER', async () => {
      const response = await send({
        ...LIST,
        url: `${ADDRESS}?filter[search]=x`,
        as: users.steward
      })

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(response, LIST)
    })

    test.each([
      ['a catalogue user', users.catalogueUser],
      ['a user with only the DataOwner role', users.dataOwnerOnly]
    ])('%s gets 403 FORBIDDEN', async (_who, as) => {
      const response = await send({ ...LIST, url: ADDRESS, as })

      expect(response.statusCode).toBe(403)
      await expectResponseToMatchOpenApi(response, LIST)
    })
  })
})
