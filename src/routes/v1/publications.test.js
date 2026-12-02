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
import {
  daysFromToday,
  insertGovernanceRecords,
  newCustodianDocument
} from '#test/helpers/governance.js'
import { never } from '#test/helpers/microsoft-graph-stub.js'
import { expectResponseToMatchOpenApi } from '#test/helpers/openapi.js'
import {
  FIRST_ACCEPTANCE_DATE,
  actionDocument,
  identifiers,
  operations,
  publicationCatalogue,
  takeAction
} from '#test/helpers/publication.js'

vi.mock('@defra/hapi-auth-oidc', async () =>
  (await import('#test/helpers/web-identity.js')).hapiAuthOidcStandIn()
)

const PUBLISH = operations.publish
const PUBLICATION = actionDocument('publications')

function bodyOf(response) {
  return JSON.parse(response.payload)
}

function codesOf(response) {
  return bodyOf(response).errors.map(({ code }) => code)
}

describe('#data assets: publishing (S11, S26)', () => {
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
    stub.graph = 'ok'
  })

  afterAll(async () => {
    await stopDataAssetServer(server)
  })

  async function publish(identifier, options = {}) {
    const response = await takeAction(
      send,
      PUBLISH,
      identifier,
      options.payload ?? PUBLICATION,
      { as: users.steward, ...options }
    )
    await expectResponseToMatchOpenApi(response, PUBLISH)
    return response
  }

  function stored(identifier) {
    return server.db
      .collection(collectionNames.dataAssets)
      .findOne({ identifier })
  }

  async function historyOf(identifier) {
    const { _id } = await stored(identifier)
    return server.db
      .collection(collectionNames.dataAssetChanges)
      .find({ dataAssetId: _id })
      .toArray()
  }

  function readAs(identifier, as) {
    return send({ ...READ, url: `/v1/data-assets/${identifier}`, as })
  }

  describe('Publish a complete Data Asset', () => {
    test('a draft that passes every check is published, with no approval, and catalogue users see it (Q23)', async () => {
      expect(
        (await readAs(identifiers.readyDraft, users.catalogueUser)).statusCode
      ).toBe(404)

      const response = await publish(identifiers.readyDraft)

      expect(response.statusCode).toBe(201)
      expect(response.headers.etag).toBe('"2"')
      expect(response.headers.location).toBeUndefined()
      expect((await stored(identifiers.readyDraft)).publicationStateCode).toBe(
        'PUBLISHED'
      )
      expect(
        (await readAs(identifiers.readyDraft, users.catalogueUser)).statusCode
      ).toBe(200)
    })

    test('the response is the PUBLISHED change history entry, with names, not codes (A9)', async () => {
      const response = await publish(identifiers.readyDraft)
      const { data, meta } = bodyOf(response)
      const [entry] = await historyOf(identifiers.readyDraft)

      expect(data).toEqual({
        type: 'dataAssetChanges',
        id: entry._id.toHexString(),
        attributes: {
          changeTypeCode: 'PUBLISHED',
          madeByRoleCode: 'DATA_STEWARD',
          madeByName: 'Example Steward',
          attributeChanges: [
            {
              attributeName: 'publicationState',
              previousValue: 'Draft',
              newValue: 'Published'
            },
            {
              attributeName: 'acceptanceDate',
              previousValue: null,
              newValue: daysFromToday(0)
            }
          ],
          itemChanges: []
        },
        relationships: {
          dataAsset: {
            data: { type: 'dataAssets', id: identifiers.readyDraft }
          }
        },
        meta: {
          systemCreatedDateTime: entry.systemCreatedDateTime.toISOString(),
          madeByDirectoryStatus: 'found'
        }
      })
      expect(meta).toEqual({ returnedToDraft: false, recommendations: [] })
    })

    test('the change history keeps who published it, the role they acted in, and the codes, never a name', async () => {
      await publish(identifiers.readyDraft)

      expect(await historyOf(identifiers.readyDraft)).toEqual([
        expect.objectContaining({
          changeTypeCode: 'PUBLISHED',
          madeByRoleCode: 'DATA_STEWARD',
          systemCreatedByUserId: users.steward.oid,
          attributeChanges: [
            {
              attributeName: 'publicationState',
              previousValue: 'DRAFT',
              newValue: 'PUBLISHED'
            },
            {
              attributeName: 'acceptanceDate',
              previousValue: null,
              newValue: new Date(`${daysFromToday(0)}T00:00:00.000Z`)
            }
          ],
          itemChanges: []
        })
      ])
    })

    test('publishing sets the Metadata Date to today', async () => {
      await publish(identifiers.readyDraft)

      expect((await stored(identifiers.readyDraft)).metadataDate).toEqual(
        new Date(`${daysFromToday(0)}T00:00:00.000Z`)
      )
    })

    test('one log line and one audit event record it, with the members it set', async () => {
      await publish(identifiers.readyDraft)

      expect(logLinesIn(lines, 'Data asset published')).toEqual([
        expect.objectContaining({ dataAsset: { id: identifiers.readyDraft } })
      ])
      expect(
        auditEventsIn(lines).filter(
          ({ event }) => event.action === 'data-asset-published'
        )
      ).toEqual([
        expect.objectContaining({
          user: { id: users.steward.oid, roles: ['DATA_STEWARD'] },
          dataAsset: { id: identifiers.readyDraft },
          change: { memberNames: ['publicationState', 'acceptanceDate'] }
        })
      ])
    })

    test('include=dataAsset also returns the published data asset', async () => {
      const response = await publish(identifiers.readyDraft, {
        query: '?include=dataAsset'
      })
      const [included] = bodyOf(response).included

      expect(included.id).toBe(identifiers.readyDraft)
      expect(included.relationships.publicationState.data.id).toBe('PUBLISHED')
      expect(included.attributes.acceptanceDate).toBe(daysFromToday(0))
      expect(included.meta.permissions).toEqual(
        expect.objectContaining({ canPublish: false, canDeprecate: true })
      )
    })

    test('anything else in include gets 400 INVALID_QUERY_PARAMETER', async () => {
      const response = await publish(identifiers.readyDraft, {
        query: '?include=organisation'
      })

      expect(response.statusCode).toBe(400)
      expect(codesOf(response)).toEqual(['INVALID_QUERY_PARAMETER'])
    })

    test('a catalogue administrator publishes any draft, acting as an administrator', async () => {
      const response = await publish(identifiers.readyDraft, {
        as: users.administrator
      })

      expect(response.statusCode).toBe(201)
      expect(bodyOf(response).data.attributes).toEqual(
        expect.objectContaining({
          madeByRoleCode: 'CATALOGUE_ADMINISTRATOR',
          madeByName: 'Example Administrator'
        })
      )
    })

    test("the publisher's name is not available when Microsoft Entra ID can't be reached, and publishing still works", async () => {
      // Someone whose name no earlier test has read, so none is kept
      stub.graph = never

      const response = await publish(identifiers.readyDraft, {
        as: users.administratorAndSteward
      })

      expect(response.statusCode).toBe(201)
      expect(bodyOf(response).data.attributes.madeByName).toBeNull()
      expect(bodyOf(response).data.meta.madeByDirectoryStatus).toBe(
        'unavailable'
      )
      expect(
        auditEventsIn(lines).filter(
          ({ event }) => event.action === 'data-asset-action-read'
        )
      ).toEqual([])
    })

    test("the publisher's name given is recorded as personal data provided, by Entra Object ID", async () => {
      await publish(identifiers.readyDraft)

      expect(
        auditEventsIn(lines).filter(
          ({ event }) => event.action === 'data-asset-action-read'
        )
      ).toEqual([
        expect.objectContaining({
          user: expect.objectContaining({ id: users.steward.oid }),
          directoryUsers: { ids: [users.steward.oid] }
        })
      ])
    })
  })

  describe('what is counted (service plan, section 11)', () => {
    function countedMetrics() {
      return vi.spyOn(server.metrics, 'counter').mockResolvedValue(undefined)
    }

    test('each publication is counted, and a refused one is not', async () => {
      const counter = countedMetrics()

      await publish(identifiers.emptyDraft)
      await publish(identifiers.readyDraft)

      expect(counter.mock.calls).toEqual([['dataAssetPublished', 1]])
    })

    test('a material change to a published data asset counts a return to Draft', async () => {
      await publish(identifiers.readyDraft)
      const counter = countedMetrics()

      const response = await send({
        method: 'POST',
        url: `/v1/data-assets/${identifiers.readyDraft}/custodians`,
        as: users.administrator,
        headers: { 'if-match': '"2"' },
        payload: newCustodianDocument({
          organisationId: seeded.organisationId
        })
      })

      expect(response.statusCode).toBe(201)
      expect(counter.mock.calls).toEqual([['dataAssetReturnedToDraft', 1]])
    })
  })

  describe('A missing Data Custodian Organisation is a recommendation, not a blocker', () => {
    test('it is published, with DATA_CUSTODIAN_RECOMMENDED in meta.recommendations', async () => {
      const response = await publish(identifiers.noCustodianDraft)

      expect(response.statusCode).toBe(201)
      expect(bodyOf(response).meta).toEqual({
        returnedToDraft: false,
        recommendations: [
          {
            code: 'DATA_CUSTODIAN_RECOMMENDED',
            detail: 'A Data Custodian is recommended',
            member: 'custodians'
          }
        ]
      })
    })
  })

  describe('Publication is blocked until every check passes', () => {
    test('Report every outstanding check at once: one 409 error each, naming its member, and it stays a draft', async () => {
      const response = await publish(identifiers.emptyDraft)
      const { errors } = bodyOf(response)

      expect(response.statusCode).toBe(409)
      expect(errors).toHaveLength(16)
      expect(errors[0]).toEqual({
        status: '409',
        code: 'ATTRIBUTE_OUTSTANDING',
        title: 'Publication check outstanding',
        detail: 'Access Rights Description is outstanding',
        meta: { member: 'accessRightsDescription' }
      })
      expect(errors.map(({ code }) => code)).toEqual([
        ...new Array(10).fill('ATTRIBUTE_OUTSTANDING'),
        'CATEGORY_REQUIRED',
        'KEYWORD_REQUIRED',
        'JURISDICTION_REQUIRED',
        'DATA_OWNER_REQUIRED',
        'DISTRIBUTION_REQUIRED',
        'INFORMATION_ASSET_REQUIRED'
      ])

      const draft = await stored(identifiers.emptyDraft)
      expect(draft.publicationStateCode).toBe('DRAFT')
      expect(draft.systemRevisionNumber).toBe(1)
      expect(await historyOf(identifiers.emptyDraft)).toEqual([])
      expect(auditEventsIn(lines)).toEqual([])
    })

    test('Publishing sets the Acceptance Date the first time, so a first publication before the Creation Date is refused with DATES_CONFLICT (A10)', async () => {
      const response = await publish(identifiers.futureDraft)

      expect(response.statusCode).toBe(409)
      expect(bodyOf(response).errors).toEqual([
        {
          status: '409',
          code: 'DATES_CONFLICT',
          title: 'Publication check outstanding',
          detail: 'Acceptance Date cannot be before Creation Date',
          meta: { member: 'acceptanceDate' }
        }
      ])
      const draft = await stored(identifiers.futureDraft)
      expect(draft.publicationStateCode).toBe('DRAFT')
      expect(draft.acceptanceDate).toBeUndefined()
    })
  })

  describe('Publishing again keeps the first Acceptance Date (Q29)', () => {
    test('a draft sent back by a material change is published again with its first Acceptance Date', async () => {
      const response = await publish(identifiers.returnedDraft)

      expect(response.statusCode).toBe(201)
      expect(bodyOf(response).data.attributes.attributeChanges).toEqual([
        {
          attributeName: 'publicationState',
          previousValue: 'Draft',
          newValue: 'Published'
        }
      ])
      expect((await stored(identifiers.returnedDraft)).acceptanceDate).toEqual(
        new Date(`${FIRST_ACCEPTANCE_DATE}T00:00:00.000Z`)
      )
    })
  })

  describe('only a draft can be published (S11, Q26)', () => {
    test('a published data asset gets 409 INVALID_STATE_CHANGE', async () => {
      const response = await publish(identifiers.published)

      expect(response.statusCode).toBe(409)
      expect(bodyOf(response).errors[0]).toEqual(
        expect.objectContaining({
          code: 'INVALID_STATE_CHANGE',
          detail: 'Only a draft can be published'
        })
      )
    })

    test.each([
      ['deprecated', identifiers.deprecated],
      ['retired', identifiers.retired]
    ])(
      'A deprecated or retired entry cannot be published again: a %s one gets 409 INVALID_STATE_CHANGE',
      async (_state, identifier) => {
        const before = await stored(identifier)
        const response = await publish(identifier)

        expect(response.statusCode).toBe(409)
        expect(bodyOf(response).errors[0]).toEqual(
          expect.objectContaining({
            code: 'INVALID_STATE_CHANGE',
            detail:
              'A deprecated or retired data asset cannot be published again'
          })
        )
        expect(await stored(identifier)).toEqual(before)
      }
    )
  })

  describe('the request', () => {
    test('without If-Match gets 428 REVISION_REQUIRED', async () => {
      const response = await publish(identifiers.readyDraft, { ifMatch: null })

      expect(response.statusCode).toBe(428)
      expect(codesOf(response)).toEqual(['REVISION_REQUIRED'])
    })

    test('after someone else saved a change gets 412 REVISION_MISMATCH, and nothing changes', async () => {
      const response = await publish(identifiers.readyDraft, {
        ifMatch: '"7"'
      })

      expect(response.statusCode).toBe(412)
      expect(codesOf(response)).toEqual(['REVISION_MISMATCH'])
      expect((await stored(identifiers.readyDraft)).publicationStateCode).toBe(
        'DRAFT'
      )
    })

    test('with another type gets 409 ID_MISMATCH', async () => {
      const response = await publish(identifiers.readyDraft, {
        payload: actionDocument('retirements')
      })

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['ID_MISMATCH'])
    })

    test('with an id gets 403 READ_ONLY', async () => {
      const response = await publish(identifiers.readyDraft, {
        payload: actionDocument('publications', { id: 'DA11111' })
      })

      expect(response.statusCode).toBe(403)
      expect(codesOf(response)).toEqual(['READ_ONLY'])
    })

    test('with any other member gets 400 UNKNOWN_MEMBER', async () => {
      const response = await publish(identifiers.readyDraft, {
        payload: actionDocument('publications', {
          attributes: { acceptanceDate: '2026-01-01' }
        })
      })

      expect(response.statusCode).toBe(400)
      expect(codesOf(response)).toEqual(['UNKNOWN_MEMBER'])
    })
  })

  describe('only its managers publish it', () => {
    test('no token gets 401', async () => {
      const response = await publish(identifiers.readyDraft, { as: null })

      expect(response.statusCode).toBe(401)
    })

    test.each([
      ['no catalogue role', { ...users.catalogueUser, roles: [] }],
      ['only the DataOwner role', users.dataOwnerOnly],
      ['a catalogue user', users.catalogueUser]
    ])('%s gets 403 FORBIDDEN', async (_who, as) => {
      const response = await publish(identifiers.readyDraft, { as })

      expect(response.statusCode).toBe(403)
      expect(codesOf(response)).toEqual(['FORBIDDEN'])
    })

    test('a data steward who is not its Data Steward gets 404 for a draft, so it is never revealed', async () => {
      const response = await publish(identifiers.hiddenDraft)

      expect(response.statusCode).toBe(404)
      expect(codesOf(response)).toEqual(['NOT_FOUND'])
    })

    test('a data steward who is not its Data Steward gets 403 FORBIDDEN for a published one they can see', async () => {
      const response = await publish(identifiers.otherPublished)

      expect(response.statusCode).toBe(403)
      expect(codesOf(response)).toEqual(['FORBIDDEN'])
    })

    test('an unknown data asset gets 404', async () => {
      const response = await publish(identifiers.unknown)

      expect(response.statusCode).toBe(404)
    })
  })
})
