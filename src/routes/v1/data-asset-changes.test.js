import { collectionNames } from '#/database/collection-names.js'
import { idFromText, newId } from '#/repositories/ids.js'
import {
  auditEventsIn,
  captureStdout,
  day,
  insertDataAssets,
  resetDataAssets,
  seedOrganisationAndPeople,
  sender,
  startDataAssetServer,
  stopDataAssetServer,
  users
} from '#test/helpers/data-assets.js'
import { insertGovernanceRecords } from '#test/helpers/governance.js'
import { never } from '#test/helpers/microsoft-graph-stub.js'
import { expectResponseToMatchOpenApi } from '#test/helpers/openapi.js'
import {
  actionDocument,
  addressOf,
  identifiers,
  operations,
  publicationCatalogue,
  takeAction
} from '#test/helpers/publication.js'

vi.mock('@defra/hapi-auth-oidc', async () =>
  (await import('#test/helpers/web-identity.js')).hapiAuthOidcStandIn()
)

const READ = operations.readChanges
const CHANGES = 'changes'
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

function bodyOf(response) {
  return JSON.parse(response.payload)
}

describe('#data assets: change history (CAT-NFR-025, Q28, Q43)', () => {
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
  })

  afterEach(() => {
    vi.restoreAllMocks()
    stub.graph = 'ok'
  })

  afterAll(async () => {
    await stopDataAssetServer(server)
  })

  async function readChanges(identifier, { as = users.steward, query } = {}) {
    const response = await send({
      ...READ,
      url: `${addressOf(identifier, CHANGES)}${query ?? ''}`,
      as
    })
    await expectResponseToMatchOpenApi(response, READ)
    return response
  }

  async function publish(identifier, { as = users.steward, ifMatch }) {
    const response = await takeAction(
      send,
      operations.publish,
      identifier,
      actionDocument('publications'),
      { as, ifMatch }
    )
    expect(response.statusCode).toBe(201)
  }

  // Publishes the ready draft, changes its description, which sends it
  // back to Draft, and publishes it again as an administrator
  async function publishChangeAndPublishAgain() {
    await publish(identifiers.readyDraft, { ifMatch: '"1"' })
    const changed = await send({
      method: 'PATCH',
      url: `/v1/data-assets/${identifiers.readyDraft}`,
      as: users.steward,
      headers: { 'if-match': '"2"' },
      payload: {
        data: {
          type: 'dataAssets',
          id: identifiers.readyDraft,
          attributes: { description: 'A made-up data asset, changed' }
        }
      }
    })
    expect(changed.statusCode).toBe(200)
    await publish(identifiers.readyDraft, {
      as: users.administrator,
      ifMatch: '"3"'
    })
  }

  async function insertEntry(identifier, entry) {
    const { _id } = await server.db
      .collection(collectionNames.dataAssets)
      .findOne({ identifier })
    await server.db.collection(collectionNames.dataAssetChanges).insertOne({
      _id: newId(),
      dataAssetId: _id,
      itemChanges: [],
      attributeChanges: [],
      systemCreatedDateTime: new Date('2026-01-01T09:00:00.000Z'),
      systemCreatedByUserId: users.steward.oid,
      ...entry
    })
  }

  describe('its managers read it', () => {
    test('newest first: who, the role they acted in, when, and the old and new values as names', async () => {
      const counter = vi
        .spyOn(server.metrics, 'counter')
        .mockResolvedValue(undefined)
      await publishChangeAndPublishAgain()
      // Each publication, and the return to Draft, is counted
      expect(counter.mock.calls).toEqual([
        ['dataAssetPublished', 1],
        ['dataAssetReturnedToDraft', 1],
        ['dataAssetPublished', 1]
      ])

      const response = await readChanges(identifiers.readyDraft)

      expect(response.statusCode).toBe(200)
      expect(response.headers.etag).toBe('"4"')
      const { data, meta } = bodyOf(response)
      expect(meta).toEqual({
        total: 4,
        page: { number: 1, size: 10, totalPages: 1 }
      })
      expect(
        data.map(({ attributes }) => [
          attributes.changeTypeCode,
          attributes.madeByRoleCode,
          attributes.madeByName
        ])
      ).toEqual([
        ['PUBLISHED', 'CATALOGUE_ADMINISTRATOR', 'Example Administrator'],
        ['RETURNED_TO_DRAFT', 'DATA_STEWARD', 'Example Steward'],
        ['CHANGED', 'DATA_STEWARD', 'Example Steward'],
        ['PUBLISHED', 'DATA_STEWARD', 'Example Steward']
      ])
      expect(data[2].attributes.attributeChanges).toEqual([
        {
          attributeName: 'description',
          previousValue: 'A made-up data asset',
          newValue: 'A made-up data asset, changed'
        }
      ])
      expect(data[1].attributes.attributeChanges).toEqual([
        {
          attributeName: 'publicationState',
          previousValue: 'Published',
          newValue: 'Draft'
        }
      ])
      // Publishing again keeps the first Acceptance Date
      expect(data[0].attributes.attributeChanges).toEqual([
        {
          attributeName: 'publicationState',
          previousValue: 'Draft',
          newValue: 'Published'
        }
      ])
      for (const entry of data) {
        expect(entry.meta).toEqual({
          systemCreatedDateTime: expect.stringMatching(ISO_DATE_TIME),
          madeByDirectoryStatus: 'found'
        })
        expect(entry.relationships.dataAsset.data).toEqual({
          type: 'dataAssets',
          id: identifiers.readyDraft
        })
        expect(entry.links).toBeUndefined()
      }
    })

    test('codes and internal IDs in an entry are shown as names, with people named from Microsoft Entra ID (A9)', async () => {
      const { personIds, organisationId, records } = seeded
      await insertEntry(identifiers.readyDraft, {
        changeTypeCode: 'CREATED',
        madeByRoleCode: 'DATA_STEWARD',
        attributeChanges: [
          {
            attributeName: 'organisation',
            previousValue: null,
            newValue: idFromText(organisationId)
          },
          {
            attributeName: 'creator',
            previousValue: null,
            newValue: idFromText(personIds.creator)
          },
          {
            attributeName: 'domain',
            previousValue: 'HOLDING',
            newValue: 'ANIMAL'
          },
          {
            attributeName: 'creationDate',
            previousValue: null,
            newValue: day('2026-01-05')
          }
        ],
        itemChanges: [
          {
            memberName: 'governanceAssignments',
            changeKindCode: 'ADDED',
            itemId: newId(),
            personId: idFromText(personIds.steward),
            governanceRoleCode: 'DATA_STEWARD',
            effectiveFromDate: day('2026-01-01')
          },
          {
            memberName: 'custodians',
            changeKindCode: 'ADDED',
            itemId: newId(),
            organisationId: idFromText(records.custodianOrganisation),
            effectiveFromDate: day('2026-01-01'),
            effectiveToDate: day('2026-12-31')
          },
          {
            memberName: 'categories',
            changeKindCode: 'ADDED',
            code: 'MOVEMENT'
          },
          {
            memberName: 'keywords',
            changeKindCode: 'ADDED',
            itemId: idFromText(records.keyword),
            itemName: 'example governance keyword'
          }
        ]
      })

      const response = await readChanges(identifiers.readyDraft)
      const [{ attributes }] = bodyOf(response).data
      const organisation = await server.db
        .collection(collectionNames.organisations)
        .findOne({ _id: idFromText(organisationId) })

      expect(attributes.attributeChanges).toEqual([
        {
          attributeName: 'organisation',
          previousValue: null,
          newValue: organisation.name
        },
        {
          attributeName: 'creator',
          previousValue: null,
          newValue: 'Example Creator'
        },
        {
          attributeName: 'domain',
          previousValue: 'Holding',
          newValue: 'Animal'
        },
        {
          attributeName: 'creationDate',
          previousValue: null,
          newValue: '2026-01-05'
        }
      ])
      expect(attributes.itemChanges).toEqual([
        {
          memberName: 'governanceAssignments',
          changeKindCode: 'ADDED',
          itemName: 'Data Steward Example Steward, from 2026-01-01'
        },
        {
          memberName: 'custodians',
          changeKindCode: 'ADDED',
          itemName:
            'Data Custodian Example Custodian Agency, from 2026-01-01 to 2026-12-31'
        },
        {
          memberName: 'categories',
          changeKindCode: 'ADDED',
          itemName: expect.any(String)
        },
        {
          memberName: 'keywords',
          changeKindCode: 'ADDED',
          itemName: 'example governance keyword'
        }
      ])
    })

    test('a code or record with no name is shown as it is stored, or as not available', async () => {
      await insertEntry(identifiers.readyDraft, {
        changeTypeCode: 'CHANGED',
        madeByRoleCode: 'DATA_STEWARD',
        attributeChanges: [
          {
            attributeName: 'domain',
            previousValue: null,
            newValue: 'EXAMPLE_UNKNOWN'
          },
          {
            attributeName: 'informationAsset',
            previousValue: null,
            newValue: idFromText('00000000-0000-4000-8000-0000000009f1')
          },
          {
            attributeName: 'creator',
            previousValue: null,
            newValue: idFromText('00000000-0000-4000-8000-0000000009f2')
          }
        ]
      })

      const [{ attributes }] = bodyOf(
        await readChanges(identifiers.readyDraft)
      ).data

      expect(
        attributes.attributeChanges.map(({ newValue }) => newValue)
      ).toEqual(['EXAMPLE_UNKNOWN', 'Name not available', 'Name not available'])
    })

    test('the names it gives are recorded in the audit stream, by Entra Object ID, never the names', async () => {
      await publish(identifiers.readyDraft, { ifMatch: '"1"' })
      lines = captureStdout()

      await readChanges(identifiers.readyDraft)

      const provided = auditEventsIn(lines).filter(
        ({ event }) => event.action === 'data-asset-changes-read'
      )
      expect(provided).toEqual([
        expect.objectContaining({
          user: expect.objectContaining({ id: users.steward.oid }),
          directoryUsers: { ids: [users.steward.oid] }
        })
      ])
      expect(JSON.stringify(provided)).not.toContain('Example Steward')
    })

    test("names are not available when Microsoft Entra ID can't be reached, and the history is still shown", async () => {
      await insertEntry(identifiers.readyDraft, {
        changeTypeCode: 'CHANGED',
        madeByRoleCode: 'DATA_STEWARD',
        // Someone whose name no earlier test has read, so none is kept
        systemCreatedByUserId: users.administratorAndSteward.oid
      })
      stub.graph = never

      const response = await readChanges(identifiers.readyDraft)
      const [entry] = bodyOf(response).data

      expect(response.statusCode).toBe(200)
      expect(entry.attributes.madeByName).toBeNull()
      expect(entry.meta.madeByDirectoryStatus).toBe('unavailable')
    })

    test('a change the service made itself has no name to show', async () => {
      await insertEntry(identifiers.readyDraft, {
        changeTypeCode: 'CHANGED',
        madeByRoleCode: 'CATALOGUE_ADMINISTRATOR',
        systemCreatedByUserId: 'system'
      })

      const [entry] = bodyOf(await readChanges(identifiers.readyDraft)).data

      expect(entry.attributes.madeByName).toBeNull()
      expect(entry.meta.madeByDirectoryStatus).toBe('notFound')
    })

    test('LDATSPR-68: a change the service made itself, as SYSTEM, has no name, is not applicable, and never reads Microsoft Entra ID or records anyone as provided', async () => {
      await insertEntry(identifiers.readyDraft, {
        changeTypeCode: 'CREATED',
        madeByRoleCode: 'SYSTEM',
        systemCreatedByUserId: 'system'
      })
      stub.graphCalls.length = 0
      lines = captureStdout()

      const response = await readChanges(identifiers.readyDraft)
      const [entry] = bodyOf(response).data

      expect(response.statusCode).toBe(200)
      expect(entry.attributes.madeByRoleCode).toBe('SYSTEM')
      expect(entry.attributes.madeByName).toBeNull()
      expect(entry.meta.madeByDirectoryStatus).toBe('notApplicable')
      expect(stub.graphCalls).toEqual([])
      expect(JSON.stringify(auditEventsIn(lines))).not.toContain('system')
    })

    describe('when nothing has changed, nothing is read from Microsoft Entra ID or recorded as provided', () => {
      beforeEach(async () => {
        await insertEntry(identifiers.readyDraft, {
          changeTypeCode: 'CHANGED',
          madeByRoleCode: 'CATALOGUE_ADMINISTRATOR',
          systemCreatedByUserId: users.administrator.oid
        })
        stub.graphCalls.length = 0
        lines = captureStdout()
      })

      test('answers 304 to If-None-Match with its current ETag', async () => {
        const response = await send({
          ...READ,
          url: addressOf(identifiers.readyDraft, CHANGES),
          as: users.steward,
          headers: { 'if-none-match': '"1"' }
        })

        expect(response.statusCode).toBe(304)
        await expectResponseToMatchOpenApi(response, READ)
        expect(response.headers.etag).toBe('"1"')
        expect(stub.graphCalls).toEqual([])
        expect(auditEventsIn(lines)).toEqual([])
      })

      test('answers HEAD with its ETag and no body', async () => {
        const response = await send({
          method: 'HEAD',
          url: addressOf(identifiers.readyDraft, CHANGES),
          as: users.steward
        })

        expect(response.statusCode).toBe(200)
        expect(response.headers.etag).toBe('"1"')
        expect(response.headers['content-type']).toBe(
          'application/vnd.api+json'
        )
        expect(response.payload).toBe('')
        expect(stub.graphCalls).toEqual([])
        expect(auditEventsIn(lines)).toEqual([])
      })

      test('still answers 404 for a data asset the user cannot see', async () => {
        const response = await send({
          ...READ,
          url: addressOf(identifiers.hiddenDraft, CHANGES),
          as: users.steward,
          headers: { 'if-none-match': '"1"' }
        })

        expect(response.statusCode).toBe(404)
        expect(stub.graphCalls).toEqual([])
        expect(auditEventsIn(lines)).toEqual([])
      })
    })

    test('in pages: page[size] and page[number], with links to the others', async () => {
      await publishChangeAndPublishAgain()

      const response = await readChanges(identifiers.readyDraft, {
        query: '?page[number]=2&page[size]=3'
      })
      const { data, links, meta } = bodyOf(response)

      expect(data.map(({ attributes }) => attributes.changeTypeCode)).toEqual([
        'PUBLISHED'
      ])
      expect(meta).toEqual({
        total: 4,
        page: { number: 2, size: 3, totalPages: 2 }
      })
      const address = `/v1/data-assets/${identifiers.readyDraft}/changes`
      expect(links).toEqual({
        self: `${address}?page%5Bnumber%5D=2&page%5Bsize%5D=3`,
        first: `${address}?page%5Bnumber%5D=1&page%5Bsize%5D=3`,
        prev: `${address}?page%5Bnumber%5D=1&page%5Bsize%5D=3`,
        next: null,
        last: `${address}?page%5Bnumber%5D=2&page%5Bsize%5D=3`
      })
    })

    test('a page past the last has no entries, and still gives the total', async () => {
      await publish(identifiers.readyDraft, { ifMatch: '"1"' })

      const { data, meta } = bodyOf(
        await readChanges(identifiers.readyDraft, {
          query: '?page[number]=5'
        })
      )

      expect(data).toEqual([])
      expect(meta.total).toBe(1)
    })

    test('a data asset with no history yet has none', async () => {
      const { data, meta } = bodyOf(await readChanges(identifiers.emptyDraft))

      expect(data).toEqual([])
      expect(meta.total).toBe(0)
    })

    test('a page size over 100 gets 400 INVALID_QUERY_PARAMETER', async () => {
      const response = await readChanges(identifiers.readyDraft, {
        query: '?page[size]=101'
      })

      expect(response.statusCode).toBe(400)
      expect(bodyOf(response).errors[0].code).toBe('INVALID_QUERY_PARAMETER')
    })

    test("a catalogue administrator reads any data asset's history, including a retired one", async () => {
      const response = await readChanges(identifiers.hiddenRetired, {
        as: users.administrator
      })

      expect(response.statusCode).toBe(200)
    })
  })

  describe('only its managers read it', () => {
    test('no token gets 401', async () => {
      const response = await readChanges(identifiers.published, { as: null })

      expect(response.statusCode).toBe(401)
    })

    test.each([
      ['a catalogue user', users.catalogueUser],
      ['only the DataOwner role', users.dataOwnerOnly],
      ['its Data Owner, who is not its Data Steward (Q40)', users.owner],
      ['a data steward who is not its Data Steward', users.otherSteward]
    ])('%s gets 403 FORBIDDEN for a published data asset', async (_who, as) => {
      const response = await readChanges(identifiers.published, { as })

      expect(response.statusCode).toBe(403)
      expect(bodyOf(response).errors[0].code).toBe('FORBIDDEN')
    })

    test.each([
      ["someone else's draft", identifiers.hiddenDraft],
      ['an unknown data asset', identifiers.unknown]
    ])('%s gets 404', async (_what, identifier) => {
      const response = await readChanges(identifier)

      expect(response.statusCode).toBe(404)
    })
  })
})
