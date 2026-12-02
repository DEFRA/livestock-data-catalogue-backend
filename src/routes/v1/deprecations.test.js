import { collectionNames } from '#/database/collection-names.js'
import { idFromText } from '#/repositories/ids.js'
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
  EARLIER_REPLACEMENT_ID,
  actionDocument,
  identifiers,
  operations,
  publicationCatalogue,
  takeAction
} from '#test/helpers/publication.js'

vi.mock('@defra/hapi-auth-oidc', async () =>
  (await import('#test/helpers/web-identity.js')).hapiAuthOidcStandIn()
)

const DEPRECATE = operations.deprecate
const MAX_RELATIONSHIPS = 100

function bodyOf(response) {
  return JSON.parse(response.payload)
}

function codesOf(response) {
  return bodyOf(response).errors.map(({ code }) => code)
}

function deprecation(replacementIdentifier) {
  return actionDocument('deprecations', {
    relationships: {
      replacement: {
        data:
          replacementIdentifier === null
            ? null
            : { type: 'dataAssets', id: replacementIdentifier }
      }
    }
  })
}

describe('#data assets: deprecating (S11, S16)', () => {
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

  async function deprecate(identifier, payload, options = {}) {
    const response = await takeAction(send, DEPRECATE, identifier, payload, {
      as: users.steward,
      ...options
    })
    await expectResponseToMatchOpenApi(response, DEPRECATE)
    return response
  }

  function stored(identifier) {
    return server.db
      .collection(collectionNames.dataAssets)
      .findOne({ identifier })
  }

  function relationshipsOf(document) {
    return document.relationships.map(
      ({ targetResourceIdentifier, relationshipTypeCode }) => [
        relationshipTypeCode,
        targetResourceIdentifier
      ]
    )
  }

  describe('Deprecate or retire a published entry: deprecate it', () => {
    test('naming its replacement, it is deprecated, the replacement replaces any earlier one, and catalogue users still see it', async () => {
      const before = await stored(identifiers.published)

      const response = await deprecate(
        identifiers.published,
        deprecation(identifiers.otherPublished)
      )

      expect(response.statusCode).toBe(201)
      expect(response.headers.etag).toBe('"2"')
      expect(response.headers.location).toBeUndefined()
      const after = await stored(identifiers.published)
      expect(after.publicationStateCode).toBe('DEPRECATED')
      expect(after.lifecycleStateCode).toBe(before.lifecycleStateCode)
      expect(relationshipsOf(after)).toEqual([
        ['RELATED_TO', identifiers.otherPublished],
        ['REPLACED_BY', identifiers.otherPublished]
      ])
      // The relationships it keeps are kept as they were
      expect(after.relationships[0]).toEqual(before.relationships[1])
      const read = await send({
        ...READ,
        url: `/v1/data-assets/${identifiers.published}`,
        as: users.catalogueUser
      })
      expect(read.statusCode).toBe(200)
    })

    test('the response is the DEPRECATED change history entry, with the replacement it removed and added', async () => {
      const response = await deprecate(
        identifiers.published,
        deprecation(identifiers.otherPublished)
      )

      expect(bodyOf(response).data.attributes).toEqual({
        changeTypeCode: 'DEPRECATED',
        madeByRoleCode: 'DATA_STEWARD',
        madeByName: 'Example Steward',
        attributeChanges: [
          {
            attributeName: 'publicationState',
            previousValue: 'Published',
            newValue: 'Deprecated'
          }
        ],
        itemChanges: [
          {
            memberName: 'dataAssetRelationships',
            changeKindCode: 'REMOVED',
            itemName: `Replaced by ${identifiers.otherDeprecated}`
          },
          {
            memberName: 'dataAssetRelationships',
            changeKindCode: 'ADDED',
            itemName: `Replaced by ${identifiers.otherPublished}`
          }
        ]
      })
      expect(bodyOf(response).meta).toEqual({ returnedToDraft: false })
    })

    test('one log line and one audit event record it, with the members it changed', async () => {
      await deprecate(
        identifiers.published,
        deprecation(identifiers.otherPublished)
      )

      expect(logLinesIn(lines, 'Data asset deprecated')).toEqual([
        expect.objectContaining({ dataAsset: { id: identifiers.published } })
      ])
      expect(
        auditEventsIn(lines).filter(
          ({ event }) => event.action === 'data-asset-deprecated'
        )
      ).toEqual([
        expect.objectContaining({
          dataAsset: { id: identifiers.published },
          change: {
            memberNames: ['publicationState', 'dataAssetRelationships']
          }
        })
      ])
    })

    test('naming the replacement it already records keeps that relationship as it is', async () => {
      const response = await deprecate(
        identifiers.published,
        deprecation(identifiers.otherDeprecated)
      )

      expect(response.statusCode).toBe(201)
      expect(bodyOf(response).data.attributes.itemChanges).toEqual([])
      const after = await stored(identifiers.published)
      expect(after.relationships[0]._id).toEqual(
        idFromText(EARLIER_REPLACEMENT_ID)
      )
      expect(relationshipsOf(after)).toEqual([
        ['REPLACED_BY', identifiers.otherDeprecated],
        ['RELATED_TO', identifiers.otherPublished]
      ])
    })

    test('naming no replacement leaves its relationships as they are', async () => {
      const response = await deprecate(identifiers.published, deprecation(null))

      expect(response.statusCode).toBe(201)
      expect(bodyOf(response).data.attributes.itemChanges).toEqual([])
      expect(relationshipsOf(await stored(identifiers.published))).toEqual([
        ['REPLACED_BY', identifiers.otherDeprecated],
        ['RELATED_TO', identifiers.otherPublished]
      ])
    })

    test('include=dataAsset also returns the deprecated data asset with its replacement', async () => {
      const response = await deprecate(
        identifiers.published,
        deprecation(identifiers.otherPublished),
        { query: '?include=dataAsset' }
      )
      const [included] = bodyOf(response).included

      expect(included.relationships.publicationState.data.id).toBe('DEPRECATED')
      expect(included.relationships.dataAssetRelationships.data).toHaveLength(2)
      expect(included.meta.permissions).toEqual(
        expect.objectContaining({ canDeprecate: false, canRetire: true })
      )
    })

    test('a catalogue administrator deprecates any published data asset', async () => {
      const response = await deprecate(
        identifiers.otherPublished,
        deprecation(null),
        { as: users.administrator }
      )

      expect(response.statusCode).toBe(201)
    })

    test('a 101st relationship gets 409 LIST_FULL, and nothing changes (A8)', async () => {
      const relationships = Array.from(
        { length: MAX_RELATIONSHIPS },
        (_, position) => ({
          _id: idFromText(
            `00000000-0000-4000-8000-${String(position).padStart(12, '0')}`
          ),
          targetResourceIdentifier: `https://example.org/report-${position}`,
          relationshipTypeCode: 'RELATED_TO'
        })
      )
      await server.db
        .collection(collectionNames.dataAssets)
        .updateOne(
          { identifier: identifiers.published },
          { $set: { relationships } }
        )

      const response = await deprecate(
        identifiers.published,
        deprecation(identifiers.otherPublished)
      )

      expect(response.statusCode).toBe(409)
      expect(bodyOf(response).errors[0]).toEqual(
        expect.objectContaining({
          code: 'LIST_FULL',
          detail: 'A data asset can have up to 100 related resources'
        })
      )
      expect((await stored(identifiers.published)).publicationStateCode).toBe(
        'PUBLISHED'
      )
    })
  })

  describe('the replacement', () => {
    test.each([
      ["someone else's draft", identifiers.hiddenDraft],
      ["someone else's retired data asset", identifiers.hiddenRetired],
      ['a data asset that does not exist', identifiers.unknown]
    ])(
      '%s gets 404 UNKNOWN_DATA_ASSET, so a hidden one is never revealed (A3)',
      async (_what, replacement) => {
        const response = await deprecate(
          identifiers.published,
          deprecation(replacement)
        )

        expect(response.statusCode).toBe(404)
        expect(bodyOf(response).errors).toEqual([
          expect.objectContaining({
            code: 'UNKNOWN_DATA_ASSET',
            source: { pointer: '/data/relationships/replacement' }
          })
        ])
        expect((await stored(identifiers.published)).publicationStateCode).toBe(
          'PUBLISHED'
        )
      }
    )

    test.each([
      ['the data asset itself', identifiers.published],
      ['a draft the user manages', identifiers.ownDraft],
      ['a retired data asset the user manages', identifiers.retired]
    ])('%s gets 422 INVALID_REPLACEMENT', async (_what, replacement) => {
      const response = await deprecate(
        identifiers.published,
        deprecation(replacement)
      )

      expect(response.statusCode).toBe(422)
      expect(bodyOf(response).errors).toEqual([
        expect.objectContaining({
          code: 'INVALID_REPLACEMENT',
          source: { pointer: '/data/relationships/replacement' }
        })
      ])
    })

    test('an identifier in the wrong format gets 400 INVALID_FORMAT', async () => {
      const response = await deprecate(
        identifiers.published,
        deprecation('DA0000I')
      )

      expect(response.statusCode).toBe(400)
      expect(codesOf(response)).toEqual(['INVALID_FORMAT'])
    })

    test('a deprecation that does not say whether there is one gets 400 REQUIRED', async () => {
      const response = await deprecate(
        identifiers.published,
        actionDocument('deprecations')
      )

      expect(response.statusCode).toBe(400)
      expect(codesOf(response)).toEqual(['REQUIRED'])
    })
  })

  describe('only a published data asset can be deprecated', () => {
    test.each([
      ['a draft', identifiers.readyDraft],
      ['a deprecated data asset', identifiers.deprecated],
      ['a retired data asset', identifiers.retired]
    ])(
      '%s gets 409 INVALID_STATE_CHANGE, and nothing changes',
      async (_what, identifier) => {
        const before = await stored(identifier)
        const response = await deprecate(identifier, deprecation(null))

        expect(response.statusCode).toBe(409)
        expect(bodyOf(response).errors[0]).toEqual(
          expect.objectContaining({
            code: 'INVALID_STATE_CHANGE',
            detail: 'Only a published data asset can be deprecated'
          })
        )
        expect(await stored(identifier)).toEqual(before)
      }
    )
  })

  describe('the request', () => {
    test('without If-Match gets 428 REVISION_REQUIRED', async () => {
      const response = await deprecate(
        identifiers.published,
        deprecation(null),
        { ifMatch: null }
      )

      expect(response.statusCode).toBe(428)
    })

    test('after someone else saved a change gets 412 REVISION_MISMATCH', async () => {
      const response = await deprecate(
        identifiers.published,
        deprecation(null),
        { ifMatch: '"5"' }
      )

      expect(response.statusCode).toBe(412)
      expect((await stored(identifiers.published)).publicationStateCode).toBe(
        'PUBLISHED'
      )
    })

    test('with another type gets 409 ID_MISMATCH', async () => {
      const response = await deprecate(identifiers.published, {
        data: { ...deprecation(null).data, type: 'publications' }
      })

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['ID_MISMATCH'])
    })

    test('with an id gets 403 READ_ONLY', async () => {
      const response = await deprecate(identifiers.published, {
        data: { ...deprecation(null).data, id: identifiers.published }
      })

      expect(response.statusCode).toBe(403)
      expect(codesOf(response)).toEqual(['READ_ONLY'])
    })

    test('with any other member gets 400 UNKNOWN_MEMBER', async () => {
      const response = await deprecate(identifiers.published, {
        data: {
          ...deprecation(null).data,
          attributes: { lifecycleState: 'DEPRECATED' }
        }
      })

      expect(response.statusCode).toBe(400)
      expect(codesOf(response)).toEqual(['UNKNOWN_MEMBER'])
    })
  })

  describe('only its managers deprecate it', () => {
    test('no token gets 401', async () => {
      const response = await deprecate(
        identifiers.published,
        deprecation(null),
        { as: null }
      )

      expect(response.statusCode).toBe(401)
    })

    test.each([
      ['a catalogue user', users.catalogueUser],
      ['only the DataOwner role', users.dataOwnerOnly],
      ['its Data Owner, who is not its Data Steward (Q40)', users.owner],
      ['a data steward who is not its Data Steward', users.otherSteward]
    ])('%s gets 403 FORBIDDEN', async (_who, as) => {
      const response = await deprecate(
        identifiers.published,
        deprecation(null),
        { as }
      )

      expect(response.statusCode).toBe(403)
      expect(codesOf(response)).toEqual(['FORBIDDEN'])
    })

    test('a data steward who is not its Data Steward gets 404 for a draft', async () => {
      const response = await deprecate(
        identifiers.hiddenDraft,
        deprecation(null)
      )

      expect(response.statusCode).toBe(404)
    })
  })
})
