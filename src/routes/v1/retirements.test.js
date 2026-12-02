import { collectionNames } from '#/database/collection-names.js'
import {
  READ,
  auditEventsIn,
  captureStdout,
  insertDataAssets,
  logLinesIn,
  resetDataAssets,
  seedOrganisationAndPeople,
  sender,
  startDataAssetServer,
  stopDataAssetServer,
  users
} from '#test/helpers/data-assets.js'
import { insertGovernanceRecords } from '#test/helpers/governance.js'
import { expectResponseToMatchOpenApi } from '#test/helpers/openapi.js'
import {
  actionDocument,
  identifiers,
  operations,
  publicationCatalogue,
  takeAction
} from '#test/helpers/publication.js'

vi.mock('@defra/hapi-auth-oidc', async () =>
  (await import('#test/helpers/web-identity.js')).hapiAuthOidcStandIn()
)

const RETIRE = operations.retire
const DELETION_DATE = '2027-03-31'

function bodyOf(response) {
  return JSON.parse(response.payload)
}

function codesOf(response) {
  return bodyOf(response).errors.map(({ code }) => code)
}

function retirement(attributes) {
  return actionDocument('retirements', attributes && { attributes })
}

describe('#data assets: retiring (S06, S11, Q22)', () => {
  let server
  let stub
  let send
  let seeded
  let lines

  beforeAll(async () => {
    ;({ server, stub } = await startDataAssetServer())
    send = sender(server)
    const people = await seedOrganisationAndPeople(server.db, stub)
    seeded = { ...people, records: await insertGovernanceRecords(server.db) }
  })

  beforeEach(async () => {
    await resetDataAssets(server.db)
    await insertDataAssets(server.db, ...publicationCatalogue(seeded))
    lines = captureStdout()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await stopDataAssetServer(server)
  })

  async function retire(identifier, payload = retirement(), options = {}) {
    const response = await takeAction(send, RETIRE, identifier, payload, {
      as: users.steward,
      ...options
    })
    await expectResponseToMatchOpenApi(response, RETIRE)
    return response
  }

  function stored(identifier) {
    return server.db
      .collection(collectionNames.dataAssets)
      .findOne({ identifier })
  }

  function readAs(identifier, as) {
    return send({ ...READ, url: `/v1/data-assets/${identifier}`, as })
  }

  describe('Deprecate or retire a published entry: retire it', () => {
    test.each([
      ['published', identifiers.published, 'Published'],
      ['deprecated', identifiers.deprecated, 'Deprecated']
    ])(
      'a %s data asset is retired with its Deletion Date, and catalogue users no longer see it',
      async (_state, identifier, stateName) => {
        expect((await readAs(identifier, users.catalogueUser)).statusCode).toBe(
          200
        )

        const response = await retire(
          identifier,
          retirement({ deletionDate: DELETION_DATE })
        )

        expect(response.statusCode).toBe(201)
        expect(response.headers.etag).toBe('"2"')
        expect(response.headers.location).toBeUndefined()
        expect(bodyOf(response).data.attributes).toEqual(
          expect.objectContaining({
            changeTypeCode: 'RETIRED',
            attributeChanges: [
              {
                attributeName: 'publicationState',
                previousValue: stateName,
                newValue: 'Retired'
              },
              {
                attributeName: 'deletionDate',
                previousValue: null,
                newValue: DELETION_DATE
              }
            ],
            itemChanges: []
          })
        )
        const after = await stored(identifier)
        expect(after.publicationStateCode).toBe('RETIRED')
        expect(after.deletionDate).toEqual(
          new Date(`${DELETION_DATE}T00:00:00.000Z`)
        )
        expect((await readAs(identifier, users.catalogueUser)).statusCode).toBe(
          404
        )
        expect((await readAs(identifier, users.steward)).statusCode).toBe(200)
      }
    )

    test('the Deletion Date is optional', async () => {
      const response = await retire(identifiers.published)

      expect(response.statusCode).toBe(201)
      expect(bodyOf(response).data.attributes.attributeChanges).toEqual([
        {
          attributeName: 'publicationState',
          previousValue: 'Published',
          newValue: 'Retired'
        }
      ])
      expect((await stored(identifiers.published)).deletionDate).toBeUndefined()
    })

    test('one log line and one audit event record it, with the members it changed', async () => {
      await retire(
        identifiers.published,
        retirement({ deletionDate: DELETION_DATE })
      )

      expect(logLinesIn(lines, 'Data asset retired')).toEqual([
        expect.objectContaining({ dataAsset: { id: identifiers.published } })
      ])
      expect(
        auditEventsIn(lines).filter(
          ({ event }) => event.action === 'data-asset-retired'
        )
      ).toEqual([
        expect.objectContaining({
          dataAsset: { id: identifiers.published },
          change: { memberNames: ['publicationState', 'deletionDate'] }
        })
      ])
    })

    test('include=dataAsset also returns the retired data asset, which can no longer change', async () => {
      const response = await retire(
        identifiers.published,
        retirement({ deletionDate: DELETION_DATE }),
        { query: '?include=dataAsset' }
      )
      const [included] = bodyOf(response).included

      expect(included.attributes.deletionDate).toBe(DELETION_DATE)
      expect(included.meta.permissions).toEqual(
        expect.objectContaining({
          canManage: true,
          canPublish: false,
          canDeprecate: false,
          canRetire: false,
          canDelete: false
        })
      )
    })
  })

  describe('Retire a draft that was never published (Q22)', () => {
    test('it is retired with no publication checks', async () => {
      const response = await retire(identifiers.emptyDraft)

      expect(response.statusCode).toBe(201)
      expect(bodyOf(response).data.attributes.attributeChanges).toEqual([
        {
          attributeName: 'publicationState',
          previousValue: 'Draft',
          newValue: 'Retired'
        }
      ])
      expect((await stored(identifiers.emptyDraft)).publicationStateCode).toBe(
        'RETIRED'
      )
    })

    test('a Deletion Date for a draft gets 403 READ_ONLY, and it stays a draft', async () => {
      const response = await retire(
        identifiers.readyDraft,
        retirement({ deletionDate: DELETION_DATE })
      )

      expect(response.statusCode).toBe(403)
      expect(bodyOf(response).errors).toEqual([
        expect.objectContaining({
          code: 'READ_ONLY',
          source: { pointer: '/data/attributes/deletionDate' }
        })
      ])
      expect((await stored(identifiers.readyDraft)).publicationStateCode).toBe(
        'DRAFT'
      )
    })
  })

  describe('a retired data asset cannot change again', () => {
    test('retiring it again gets 409 INVALID_STATE_CHANGE', async () => {
      const response = await retire(identifiers.retired)

      expect(response.statusCode).toBe(409)
      expect(bodyOf(response).errors[0]).toEqual(
        expect.objectContaining({
          code: 'INVALID_STATE_CHANGE',
          detail: 'A retired data asset cannot be retired again'
        })
      )
    })
  })

  describe('the request', () => {
    test.each([
      ['a date and time', '2027-03-31T10:00:00Z', 'NOT_A_DATE'],
      ['a date that does not exist', '2027-02-30', 'NOT_A_REAL_DATE']
    ])('%s as the Deletion Date gets 400 %s', async (_what, value, code) => {
      const response = await retire(
        identifiers.published,
        retirement({ deletionDate: value })
      )

      expect(response.statusCode).toBe(400)
      expect(codesOf(response)).toEqual([code])
    })

    test('any other attribute gets 400 UNKNOWN_MEMBER', async () => {
      const response = await retire(
        identifiers.published,
        retirement({ acceptanceDate: DELETION_DATE })
      )

      expect(response.statusCode).toBe(400)
      expect(codesOf(response)).toEqual(['UNKNOWN_MEMBER'])
    })

    test('without If-Match gets 428 REVISION_REQUIRED', async () => {
      const response = await retire(identifiers.published, retirement(), {
        ifMatch: null
      })

      expect(response.statusCode).toBe(428)
    })

    test('after someone else saved a change gets 412 REVISION_MISMATCH', async () => {
      const response = await retire(identifiers.published, retirement(), {
        ifMatch: '"2"'
      })

      expect(response.statusCode).toBe(412)
      expect((await stored(identifiers.published)).publicationStateCode).toBe(
        'PUBLISHED'
      )
    })

    test('with another type gets 409 ID_MISMATCH', async () => {
      const response = await retire(
        identifiers.published,
        actionDocument('deprecations')
      )

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['ID_MISMATCH'])
    })

    test('with an id gets 403 READ_ONLY', async () => {
      const response = await retire(identifiers.published, {
        data: { type: 'retirements', id: identifiers.published }
      })

      expect(response.statusCode).toBe(403)
      expect(codesOf(response)).toEqual(['READ_ONLY'])
    })
  })

  describe('only its managers retire it', () => {
    test('no token gets 401', async () => {
      const response = await retire(identifiers.published, retirement(), {
        as: null
      })

      expect(response.statusCode).toBe(401)
    })

    test.each([
      ['a catalogue user', users.catalogueUser],
      ['only the DataOwner role', users.dataOwnerOnly],
      ['a data steward who is not its Data Steward', users.otherSteward]
    ])('%s gets 403 FORBIDDEN', async (_who, as) => {
      const response = await retire(identifiers.published, retirement(), {
        as
      })

      expect(response.statusCode).toBe(403)
      expect(codesOf(response)).toEqual(['FORBIDDEN'])
    })

    test.each([
      ["someone else's draft", identifiers.hiddenDraft],
      ["someone else's retired data asset", identifiers.hiddenRetired]
    ])('%s gets 404', async (_what, identifier) => {
      const response = await retire(identifier)

      expect(response.statusCode).toBe(404)
    })

    test('a catalogue administrator retires any data asset, acting as an administrator', async () => {
      const response = await retire(identifiers.hiddenDraft, retirement(), {
        as: users.administrator
      })

      expect(response.statusCode).toBe(201)
      expect(bodyOf(response).data.attributes.madeByRoleCode).toBe(
        'CATALOGUE_ADMINISTRATOR'
      )
    })
  })
})
