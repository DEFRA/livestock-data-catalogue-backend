import { collectionNames } from '#/database/collection-names.js'
import { todayInLondon } from '#/repositories/business-dates.js'
import { idFromText } from '#/repositories/ids.js'
import {
  LIST_ADDRESS,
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
  storedAssignment,
  storedDataAsset,
  users
} from '#test/helpers/data-assets.js'
import { expectResponseToMatchOpenApi } from '#test/helpers/openapi.js'

vi.mock('@defra/hapi-auth-oidc', async () =>
  (await import('#test/helpers/web-identity.js')).hapiAuthOidcStandIn()
)

const RELATIONSHIPS_PATH = `${LIST_ADDRESS}/{dataAssetIdentifier}/data-asset-relationships`
const ADD = Object.freeze({ method: 'POST', path: RELATIONSHIPS_PATH })
const REMOVE = Object.freeze({
  method: 'DELETE',
  path: `${RELATIONSHIPS_PATH}/{relationshipId}`
})

// The steward's data assets, and others
const SOURCE = 'DA21111'
const PUBLISHED_SOURCE = 'DA22222'
const RETIRED_SOURCE = 'DA23333'
const VISIBLE_TARGET = 'DA31111'
const OWN_DRAFT_TARGET = 'DA32222'
const HIDDEN_DRAFT = 'DA41111'
const RETIRED_TARGET = 'DA42222'
const EXTERNAL = 'https://example.org/keeper-reports'
const EXISTING_ID = '00000000-0000-4000-8000-000000000901'
const HIDDEN_LINK_ID = '00000000-0000-4000-8000-000000000902'
const UNKNOWN_ID = '00000000-0000-4000-8000-0000000009ff'
const MAX_RELATIONSHIPS = 100

function bodyOf(response) {
  return JSON.parse(response.payload)
}

function codesOf(response) {
  return bodyOf(response).errors.map(({ code }) => code)
}

function relationshipDocument(
  targetResourceIdentifier,
  relationshipTypeCode = 'DERIVED_FROM',
  { attributes = {}, data = {} } = {}
) {
  return {
    data: {
      type: 'dataAssetRelationships',
      attributes: { targetResourceIdentifier, ...attributes },
      relationships: {
        relationshipType: {
          data: { type: 'relationshipTypes', id: relationshipTypeCode }
        }
      },
      ...data
    }
  }
}

function addressOf(identifier) {
  return `${LIST_ADDRESS}/${identifier}/data-asset-relationships`
}

describe('#data assets: relationships (S16)', () => {
  let server
  let stub
  let send
  let lines
  let organisationId
  let personIds

  beforeAll(async () => {
    ;({ server, stub } = await startDataAssetServer())
    send = sender(server)
    ;({ organisationId, personIds } = await seedOrganisationAndPeople(
      server.db,
      stub
    ))
  })

  beforeEach(async () => {
    await resetDataAssets(server.db)
    await insertDataAssets(server.db, ...catalogue())
    lines = captureStdout()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await stopDataAssetServer(server)
  })

  function managedBy(key) {
    return [storedAssignment(personIds[key], 'DATA_STEWARD')]
  }

  function dataAsset(identifier, publicationStateCode, fields = {}) {
    return storedDataAsset({
      identifier,
      organisationId,
      publicationStateCode,
      governanceAssignments: managedBy('steward'),
      ...fields
    })
  }

  function catalogue() {
    return [
      dataAsset(SOURCE, 'DRAFT', {
        relationships: [
          {
            _id: idFromText(EXISTING_ID),
            targetResourceIdentifier: VISIBLE_TARGET,
            relationshipTypeCode: 'RELATED_TO'
          },
          {
            _id: idFromText(HIDDEN_LINK_ID),
            targetResourceIdentifier: HIDDEN_DRAFT,
            relationshipTypeCode: 'RELATED_TO'
          }
        ]
      }),
      dataAsset(PUBLISHED_SOURCE, 'PUBLISHED'),
      dataAsset(RETIRED_SOURCE, 'RETIRED'),
      dataAsset(VISIBLE_TARGET, 'PUBLISHED', {
        governanceAssignments: managedBy('otherSteward')
      }),
      dataAsset(OWN_DRAFT_TARGET, 'DRAFT'),
      dataAsset(HIDDEN_DRAFT, 'DRAFT', {
        governanceAssignments: managedBy('otherSteward')
      }),
      dataAsset(RETIRED_TARGET, 'RETIRED', {
        governanceAssignments: managedBy('otherSteward')
      })
    ]
  }

  function add(
    identifier,
    payload,
    { as = users.steward, ifMatch = '"1"' } = {}
  ) {
    return send({
      ...ADD,
      url: addressOf(identifier),
      as,
      payload,
      headers: ifMatch === null ? {} : { 'if-match': ifMatch }
    })
  }

  function remove(
    identifier,
    relationshipId,
    { as = users.steward, ifMatch = '"1"' } = {}
  ) {
    return send({
      ...REMOVE,
      url: `${addressOf(identifier)}/${relationshipId}`,
      as,
      headers: ifMatch === null ? {} : { 'if-match': ifMatch }
    })
  }

  async function added(identifier, payload, options) {
    const response = await add(identifier, payload, options)
    expect(response.statusCode).toBe(201)
    await expectResponseToMatchOpenApi(response, ADD)
    return response
  }

  async function refused(identifier, payload, options) {
    const response = await add(identifier, payload, options)
    await expectResponseToMatchOpenApi(response, ADD)
    return response
  }

  function stored(identifier) {
    return server.db
      .collection(collectionNames.dataAssets)
      .findOne({ identifier })
  }

  async function relationshipsOf(identifier) {
    return ((await stored(identifier)).relationships ?? []).map(
      ({ targetResourceIdentifier, relationshipTypeCode }) => [
        targetResourceIdentifier,
        relationshipTypeCode
      ]
    )
  }

  describe('S16: Record a relationship', () => {
    test('to a data asset the user can see: 201, with the target linked, the data asset’s new ETag and no Location header', async () => {
      const response = await added(
        PUBLISHED_SOURCE,
        relationshipDocument(VISIBLE_TARGET, 'DERIVED_FROM', {
          attributes: { description: '  Example: derived from the register ' }
        })
      )

      expect(response.headers.etag).toBe('"2"')
      expect(response.headers.location).toBeUndefined()
      expect(bodyOf(response)).toEqual({
        data: {
          type: 'dataAssetRelationships',
          id: expect.stringMatching(/^[\da-f-]{36}$/),
          attributes: {
            targetResourceIdentifier: VISIBLE_TARGET,
            description: 'Example: derived from the register'
          },
          relationships: {
            relationshipType: {
              data: { type: 'relationshipTypes', id: 'DERIVED_FROM' }
            },
            target: { data: { type: 'dataAssets', id: VISIBLE_TARGET } }
          }
        },
        meta: { returnedToDraft: false }
      })
    })

    test('relationships aren’t material: a published data asset stays published, with today’s Metadata Date and no history entry', async () => {
      await added(PUBLISHED_SOURCE, relationshipDocument(VISIBLE_TARGET))

      const saved = await stored(PUBLISHED_SOURCE)
      expect(saved.publicationStateCode).toBe('PUBLISHED')
      expect(saved.metadataDate).toEqual(todayInLondon(new Date()))
      expect(saved.systemRevisionNumber).toBe(2)
      expect(
        await server.db
          .collection(collectionNames.dataAssetChanges)
          .countDocuments({})
      ).toBe(0)
    })

    test('to an https address outside the catalogue: its target is null', async () => {
      const response = await added(
        PUBLISHED_SOURCE,
        relationshipDocument(EXTERNAL, 'REFERENCED_BY')
      )

      expect(bodyOf(response).data.relationships.target).toEqual({
        data: null
      })
      expect(await relationshipsOf(PUBLISHED_SOURCE)).toEqual([
        [EXTERNAL, 'REFERENCED_BY']
      ])
    })

    test('to a draft the user manages, which they can see', async () => {
      await added(PUBLISHED_SOURCE, relationshipDocument(OWN_DRAFT_TARGET))

      expect(await relationshipsOf(PUBLISHED_SOURCE)).toEqual([
        [OWN_DRAFT_TARGET, 'DERIVED_FROM']
      ])
    })

    test('the same target with another type is another relationship', async () => {
      await added(SOURCE, relationshipDocument(VISIBLE_TARGET, 'DERIVED_FROM'))

      expect(await relationshipsOf(SOURCE)).toEqual([
        [VISIBLE_TARGET, 'RELATED_TO'],
        [HIDDEN_DRAFT, 'RELATED_TO'],
        [VISIBLE_TARGET, 'DERIVED_FROM']
      ])
    })

    test('sends one audit event and logs one line, with the data asset’s identifier, the relationship’s ID and no member names', async () => {
      const response = await added(
        PUBLISHED_SOURCE,
        relationshipDocument(EXTERNAL)
      )

      const [event] = auditEventsIn(lines)
      expect(event).toMatchObject({
        event: { action: 'data-asset-relationship-added' },
        user: { id: users.steward.oid, roles: ['DATA_STEWARD'] },
        dataAsset: { id: PUBLISHED_SOURCE },
        dataAssetRelationship: { id: bodyOf(response).data.id }
      })
      expect(event).not.toHaveProperty('change')
      expect(logLinesIn(lines, 'Data asset relationship added')).toHaveLength(1)
      expect(lines.join('\n')).not.toContain(EXTERNAL)
    })

    test('a catalogue administrator relates any data asset, even to a draft or retired one, which they can see', async () => {
      await added(PUBLISHED_SOURCE, relationshipDocument(RETIRED_TARGET), {
        as: users.administrator
      })

      expect(await relationshipsOf(PUBLISHED_SOURCE)).toEqual([
        [RETIRED_TARGET, 'DERIVED_FROM']
      ])
    })
  })

  describe('a relationship that can’t be recorded', () => {
    test.each([
      ['a draft the user can’t see', HIDDEN_DRAFT],
      ['a retired data asset the user can’t see', RETIRED_TARGET],
      ['a data asset that doesn’t exist', 'DA9ZZZZ']
    ])(
      'A3: %s gets the same 404 UNKNOWN_DATA_ASSET, and nothing is saved',
      async (_scenario, target) => {
        const response = await refused(
          PUBLISHED_SOURCE,
          relationshipDocument(target)
        )

        expect(response.statusCode).toBe(404)
        expect(bodyOf(response).errors).toEqual([
          {
            status: '404',
            code: 'UNKNOWN_DATA_ASSET',
            title: 'Unknown data asset',
            detail: 'The Data Asset does not exist',
            source: { pointer: '/data/attributes/targetResourceIdentifier' }
          }
        ])
        expect(await relationshipsOf(PUBLISHED_SOURCE)).toEqual([])
      }
    )

    test.each([
      ['an http address', 'http://example.org/keeper-reports'],
      ['an ftp address', 'ftp://files.example.gov.uk/data.csv'],
      ['a javascript: address', 'javascript:alert(1)'],
      ['text that isn’t an address', 'Example keeper reports'],
      ['an identifier in lower case', 'da31111']
    ])(
      'BQ20: %s gets 422 INVALID_RELATIONSHIP_TARGET',
      async (_scenario, target) => {
        const response = await refused(
          PUBLISHED_SOURCE,
          relationshipDocument(target)
        )

        expect(response.statusCode).toBe(422)
        expect(codesOf(response)).toEqual(['INVALID_RELATIONSHIP_TARGET'])
        expect(await relationshipsOf(PUBLISHED_SOURCE)).toEqual([])
      }
    )

    test('the data asset itself gets 422 RELATED_TO_ITSELF', async () => {
      const response = await refused(
        PUBLISHED_SOURCE,
        relationshipDocument(PUBLISHED_SOURCE)
      )

      expect(response.statusCode).toBe(422)
      expect(codesOf(response)).toEqual(['RELATED_TO_ITSELF'])
    })

    test('S16: The same relationship cannot be recorded twice: 409 RELATIONSHIP_ALREADY_RECORDED, nothing created', async () => {
      const response = await refused(
        SOURCE,
        relationshipDocument(VISIBLE_TARGET, 'RELATED_TO')
      )

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['RELATIONSHIP_ALREADY_RECORDED'])
      expect(await relationshipsOf(SOURCE)).toHaveLength(2)
    })

    test('S16: Reject an unknown relationship type: 404 UNKNOWN_CODE, in the story’s words', async () => {
      const response = await refused(
        PUBLISHED_SOURCE,
        relationshipDocument(VISIBLE_TARGET, 'COPIED_FROM')
      )

      expect(response.statusCode).toBe(404)
      expect(bodyOf(response).errors).toEqual([
        expect.objectContaining({
          code: 'UNKNOWN_CODE',
          detail: '"COPIED_FROM" is not a recognised Relationship Type',
          source: { pointer: '/data/relationships/relationshipType' }
        })
      ])
    })

    test('A8: a full list of relationships gets 409 LIST_FULL', async () => {
      await server.db.collection(collectionNames.dataAssets).updateOne(
        { identifier: PUBLISHED_SOURCE },
        {
          $set: {
            relationships: Array.from(
              { length: MAX_RELATIONSHIPS },
              (_, n) => ({
                _id: idFromText(
                  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
                ),
                targetResourceIdentifier: `https://example.org/${n}`,
                relationshipTypeCode: 'RELATED_TO'
              })
            )
          }
        }
      )

      const response = await refused(
        PUBLISHED_SOURCE,
        relationshipDocument(EXTERNAL)
      )

      expect(response.statusCode).toBe(409)
      expect(bodyOf(response).errors).toEqual([
        expect.objectContaining({
          code: 'LIST_FULL',
          detail: 'A data asset can have up to 100 related resources'
        })
      ])
    })

    test.each([
      ['no target', relationshipDocument(undefined), 'REQUIRED'],
      ['a blank target', relationshipDocument('   '), 'REQUIRED'],
      [
        'a target over 2,048 characters',
        relationshipDocument(`https://example.org/${'x'.repeat(2048)}`),
        'TOO_LONG'
      ],
      [
        'a description over 2,000 characters',
        relationshipDocument(EXTERNAL, 'DERIVED_FROM', {
          attributes: { description: 'x'.repeat(2001) }
        }),
        'TOO_LONG'
      ]
    ])('%s gets 400 %s', async (_scenario, payload, code) => {
      const response = await refused(PUBLISHED_SOURCE, payload)

      expect(response.statusCode).toBe(400)
      expect(codesOf(response)).toEqual([code])
    })

    test('a body of another type gets 409 ID_MISMATCH, and an id 403 READ_ONLY', async () => {
      const otherType = await refused(PUBLISHED_SOURCE, {
        data: { ...relationshipDocument(EXTERNAL).data, type: 'dataAssets' }
      })
      const withId = await refused(
        PUBLISHED_SOURCE,
        relationshipDocument(EXTERNAL, 'DERIVED_FROM', {
          data: { id: UNKNOWN_ID }
        })
      )

      expect(otherType.statusCode).toBe(409)
      expect(codesOf(otherType)).toEqual(['ID_MISMATCH'])
      expect(withId.statusCode).toBe(403)
      expect(codesOf(withId)).toEqual(['READ_ONLY'])
    })
  })

  describe('who can relate a data asset, its state and its revision', () => {
    test.each([
      ['a catalogue user', users.catalogueUser],
      ['a user with only the DataOwner role', users.dataOwnerOnly]
    ])('%s gets 403 FORBIDDEN', async (_who, as) => {
      const response = await refused(
        PUBLISHED_SOURCE,
        relationshipDocument(EXTERNAL),
        { as }
      )

      expect(response.statusCode).toBe(403)
      expect(codesOf(response)).toEqual(['FORBIDDEN'])
    })

    test('a data steward who doesn’t manage it gets 403 for a published one and 404 for a draft', async () => {
      const published = await refused(
        PUBLISHED_SOURCE,
        relationshipDocument(EXTERNAL),
        { as: users.otherSteward }
      )
      const draft = await refused(SOURCE, relationshipDocument(EXTERNAL), {
        as: users.otherSteward
      })

      expect(published.statusCode).toBe(403)
      expect(draft.statusCode).toBe(404)
    })

    test('a retired data asset can’t change: 409 RETIRED_IS_READ_ONLY', async () => {
      const response = await refused(
        RETIRED_SOURCE,
        relationshipDocument(EXTERNAL)
      )

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['RETIRED_IS_READ_ONLY'])
    })

    test('without If-Match it gets 428 REVISION_REQUIRED, and with an old one 412 REVISION_MISMATCH', async () => {
      const missing = await refused(
        PUBLISHED_SOURCE,
        relationshipDocument(EXTERNAL),
        { ifMatch: null }
      )
      const old = await refused(
        PUBLISHED_SOURCE,
        relationshipDocument(EXTERNAL),
        { ifMatch: '"7"' }
      )

      expect(missing.statusCode).toBe(428)
      expect(old.statusCode).toBe(412)
      expect(await relationshipsOf(PUBLISHED_SOURCE)).toEqual([])
    })

    test('BD7: 2 relationships added at once against the same revision: only one is saved', async () => {
      const responses = await Promise.all([
        add(PUBLISHED_SOURCE, relationshipDocument(EXTERNAL)),
        add(PUBLISHED_SOURCE, relationshipDocument('https://example.org/two'))
      ])

      expect(responses.map(({ statusCode }) => statusCode).sort()).toEqual([
        201, 412
      ])
      expect(await relationshipsOf(PUBLISHED_SOURCE)).toHaveLength(1)
    })
  })

  describe('A6, D42: the target can’t be deleted at the same moment', () => {
    test('adding a relationship to a data asset waits for the lock on its identifier, and frees it', async () => {
      const lock = await server.locker.lock(
        `data-asset-identifier:${OWN_DRAFT_TARGET}`
      )
      setTimeout(() => lock.free(), 300)
      const started = Date.now()

      await added(PUBLISHED_SOURCE, relationshipDocument(OWN_DRAFT_TARGET))

      expect(Date.now() - started).toBeGreaterThanOrEqual(250)
      const freed = await server.locker.lock(
        `data-asset-identifier:${OWN_DRAFT_TARGET}`
      )
      expect(freed).toBeTruthy()
      await freed.free()
    })

    test('the draft it now links to can’t be deleted: 409 DRAFT_IS_LINKED', async () => {
      await added(PUBLISHED_SOURCE, relationshipDocument(OWN_DRAFT_TARGET))

      const response = await send({
        ...READ,
        method: 'DELETE',
        url: `${LIST_ADDRESS}/${OWN_DRAFT_TARGET}`,
        as: users.steward,
        headers: { 'if-match': '"1"' }
      })

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['DRAFT_IS_LINKED'])
    })

    test('an address outside the catalogue takes no lock', async () => {
      const lock = vi.spyOn(server.locker, 'lock')

      await added(PUBLISHED_SOURCE, relationshipDocument(EXTERNAL))

      expect(lock).not.toHaveBeenCalled()
    })
  })

  describe('S16: Record a replacement', () => {
    test('REPLACES is shown to catalogue users viewing it, until the data asset it replaces is retired', async () => {
      await added(
        PUBLISHED_SOURCE,
        relationshipDocument(VISIBLE_TARGET, 'REPLACES')
      )

      const shown = await send({
        ...READ,
        url: `${LIST_ADDRESS}/${PUBLISHED_SOURCE}?include=dataAssetRelationships`,
        as: users.catalogueUser
      })
      await server.db
        .collection(collectionNames.dataAssets)
        .updateOne(
          { identifier: VISIBLE_TARGET },
          { $set: { publicationStateCode: 'RETIRED' } }
        )
      const hidden = await send({
        ...READ,
        url: `${LIST_ADDRESS}/${PUBLISHED_SOURCE}`,
        as: users.catalogueUser
      })

      expect(
        bodyOf(shown).included.map(({ attributes }) => attributes)
      ).toEqual([{ targetResourceIdentifier: VISIBLE_TARGET }])
      expect(bodyOf(hidden).data.relationships).not.toHaveProperty(
        'dataAssetRelationships'
      )
    })
  })

  describe('S16: Remove a relationship', () => {
    test('200 with meta.returnedToDraft and the data asset’s new ETag, and it’s gone', async () => {
      const response = await remove(SOURCE, EXISTING_ID)

      expect(response.statusCode).toBe(200)
      await expectResponseToMatchOpenApi(response, REMOVE)
      expect(bodyOf(response)).toEqual({ meta: { returnedToDraft: false } })
      expect(response.headers.etag).toBe('"2"')
      expect(await relationshipsOf(SOURCE)).toEqual([
        [HIDDEN_DRAFT, 'RELATED_TO']
      ])
      const saved = await stored(SOURCE)
      expect(saved.metadataDate).toEqual(todayInLondon(new Date()))
      expect(auditEventsIn(lines)).toEqual([
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'data-asset-relationship-removed'
          }),
          dataAsset: { id: SOURCE },
          dataAssetRelationship: { id: EXISTING_ID }
        })
      ])
    })

    test('A3: including one whose target the user can’t see', async () => {
      const response = await remove(SOURCE, HIDDEN_LINK_ID)

      expect(response.statusCode).toBe(200)
      expect(await relationshipsOf(SOURCE)).toEqual([
        [VISIBLE_TARGET, 'RELATED_TO']
      ])
    })

    test.each([
      ['a relationship it doesn’t have', SOURCE, UNKNOWN_ID],
      ['an ID that isn’t one', SOURCE, 'not-an-id'],
      ['a data asset with no relationships', PUBLISHED_SOURCE, EXISTING_ID]
    ])(
      '%s gets 404 NOT_FOUND',
      async (_scenario, identifier, relationshipId) => {
        const response = await remove(identifier, relationshipId)

        expect(response.statusCode).toBe(404)
        await expectResponseToMatchOpenApi(response, REMOVE)
        expect((await stored(identifier)).systemRevisionNumber).toBe(1)
      }
    )

    test('without If-Match it gets 428, and with an old one 412', async () => {
      const missing = await remove(SOURCE, EXISTING_ID, { ifMatch: null })
      const old = await remove(SOURCE, EXISTING_ID, { ifMatch: '"2"' })

      expect(missing.statusCode).toBe(428)
      await expectResponseToMatchOpenApi(missing, REMOVE)
      expect(old.statusCode).toBe(412)
      await expectResponseToMatchOpenApi(old, REMOVE)
    })

    test('someone who saved first since it was read gets 412, and nothing is removed', async () => {
      const responses = await Promise.all([
        remove(SOURCE, EXISTING_ID),
        remove(SOURCE, HIDDEN_LINK_ID)
      ])

      expect(responses.map(({ statusCode }) => statusCode).sort()).toEqual([
        200, 412
      ])
      expect(await relationshipsOf(SOURCE)).toHaveLength(1)
    })

    test('a data steward who doesn’t manage it gets 404 for a draft, and a catalogue user 403', async () => {
      const otherSteward = await remove(SOURCE, EXISTING_ID, {
        as: users.otherSteward
      })
      const reader = await remove(SOURCE, EXISTING_ID, {
        as: users.catalogueUser
      })

      expect(otherSteward.statusCode).toBe(404)
      await expectResponseToMatchOpenApi(otherSteward, REMOVE)
      expect(reader.statusCode).toBe(403)
      await expectResponseToMatchOpenApi(reader, REMOVE)
    })

    test('a retired data asset can’t change: 409 RETIRED_IS_READ_ONLY', async () => {
      const response = await remove(RETIRED_SOURCE, EXISTING_ID)

      expect(response.statusCode).toBe(409)
      await expectResponseToMatchOpenApi(response, REMOVE)
    })
  })
})
