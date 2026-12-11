import { collectionNames } from '#/database/collection-names.js'
import { addStartingRecords } from '#/database/changes/add-starting-records.js'
import {
  CREATE,
  DELETE,
  READ,
  captureStdout,
  resetDataAssets,
  seedOrganisationAndPeople,
  sender,
  startDataAssetServer,
  stopDataAssetServer,
  users
} from '#test/helpers/data-assets.js'
import {
  insertGovernanceRecords,
  link,
  newAssignmentDocument,
  operations as governanceOperations
} from '#test/helpers/governance.js'
import { expectResponseToMatchOpenApi } from '#test/helpers/openapi.js'
import {
  actionDocument,
  addressOf,
  operations as publicationOperations,
  takeAction
} from '#test/helpers/publication.js'

vi.mock('@defra/hapi-auth-oidc', async () =>
  (await import('#test/helpers/web-identity.js')).hapiAuthOidcStandIn()
)

const IDENTIFIER = 'DA11111'
const NOW = new Date('2026-12-10T09:00:00.000Z')

function bodyOf(response) {
  return JSON.parse(response.payload)
}

// The seeded starting data asset has no Data Steward, because there is no
// person to assign (LDATSPR-69, SQ2). A catalogue administrator manages any
// data asset, so they can still look after it (rules, section 1)
describe('#the starting data asset, with no Data Steward (LDATSPR-68)', () => {
  let server
  let send
  let seeded

  beforeAll(async () => {
    let stub
    ;({ server, stub } = await startDataAssetServer())
    send = sender(server)
    const people = await seedOrganisationAndPeople(server.db, stub)
    seeded = { ...people, records: await insertGovernanceRecords(server.db) }
  })

  // Each test starts with the starting data asset just added, as DA11111
  beforeEach(async () => {
    await resetDataAssets(server.db)
    await addStartingRecords.run({
      db: server.db,
      logger: { info: vi.fn(), warn: vi.fn() },
      now: NOW
    })
    captureStdout()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await stopDataAssetServer(server)
  })

  function read(as = users.administrator, include) {
    const query = include ? `?include=${include}` : ''
    return send({ ...READ, url: `/v1/data-assets/${IDENTIFIER}${query}`, as })
  }

  function patch(as, ifMatch, members) {
    return send({
      method: 'PATCH',
      url: `/v1/data-assets/${IDENTIFIER}`,
      as,
      headers: { 'if-match': ifMatch },
      payload: {
        data: { type: 'dataAssets', id: IDENTIFIER, ...members }
      }
    })
  }

  test('has no Data Steward, no Data Owner, and is a Draft', async () => {
    const response = await read()
    const { data } = bodyOf(response)

    expect(response.statusCode).toBe(200)
    await expectResponseToMatchOpenApi(response, READ)
    expect(data.attributes.titleName).toBe(
      'Livestock Unique Identifier Service'
    )
    expect(data.relationships.publicationState.data.id).toBe('DRAFT')
    expect(data.relationships).not.toHaveProperty('governanceAssignments')
  })

  test('is linked to the information asset "Livestock Unique Identifiers", which has OFFICIAL and its retention period (SQ1)', async () => {
    const { data } = bodyOf(await read())
    const information = await server.db
      .collection(collectionNames.informationAssets)
      .findOne({ name: 'Livestock Unique Identifiers' })

    expect(data.relationships.informationAsset.data).toEqual({
      type: 'informationAssets',
      id: information._id.toHexString()
    })
    expect(information).toMatchObject({
      securityClassificationCode: 'OFFICIAL',
      retentionPeriodDescription: '10 years after animal deceased'
    })
  })

  test('has one custodian, Digital, Data and Technology Services, effective from 11 December 2026 with no end, which is current (SQ2)', async () => {
    const response = await read(users.administrator, 'custodians')
    const body = bodyOf(response)
    const ddts = await server.db
      .collection(collectionNames.organisations)
      .findOne({ name: 'Digital, Data and Technology Services' })

    expect(response.statusCode).toBe(200)
    await expectResponseToMatchOpenApi(response, READ)
    expect(body.data.relationships.custodians.data).toHaveLength(1)
    expect(body.included).toEqual([
      expect.objectContaining({
        type: 'dataAssetCustodians',
        attributes: {
          effectiveFromDate: '2026-12-11',
          withdrawnFlag: false
        },
        relationships: {
          organisation: {
            data: { type: 'organisations', id: ddts._id.toHexString() }
          }
        }
      })
    ])
    const checks = await send({
      ...publicationOperations.readChecks,
      url: addressOf(IDENTIFIER, 'publication-checks'),
      as: users.administrator
    })
    const { attributes } = bodyOf(checks).data
    expect(JSON.stringify(attributes.recommendations)).not.toContain(
      'DATA_CUSTODIAN_RECOMMENDED'
    )
    expect(JSON.stringify(attributes.outstandingChecks)).not.toContain(
      'INFORMATION_ASSET_REQUIRED'
    )
  })

  test('is valid from 11 December 2026, and is still a Draft (SQ3)', async () => {
    const { data } = bodyOf(await read())

    expect(data.attributes.validFromDate).toBe('2026-12-11')
    expect(data.relationships.publicationState.data.id).toBe('DRAFT')
  })

  test('a catalogue administrator can manage it: it is theirs to change, publish, assign and delete', async () => {
    const { data } = bodyOf(await read())

    expect(data.meta.permissions).toEqual(
      expect.objectContaining({
        canManage: true,
        canAssignRoles: true,
        canPublish: true,
        canDelete: true
      })
    )
  })

  test('a data steward who is not its Data Steward cannot see it, as for any draft', async () => {
    const response = await read(users.steward)

    expect(response.statusCode).toBe(404)
  })

  test('a catalogue administrator reads its publication checks, which say what is outstanding, including that it needs a Data Owner and a Data Steward', async () => {
    const response = await send({
      ...publicationOperations.readChecks,
      url: addressOf(IDENTIFIER, 'publication-checks'),
      as: users.administrator
    })

    expect(response.statusCode).toBe(200)
    await expectResponseToMatchOpenApi(
      response,
      publicationOperations.readChecks
    )
    const codes = JSON.stringify(bodyOf(response))
    expect(codes).toContain('DATA_OWNER_REQUIRED')
    expect(codes).toContain('DATA_STEWARD_REQUIRED')
  })

  test('a catalogue administrator completes it, assigns a Data Owner and a Data Steward, and publishes it', async () => {
    const { personIds, records } = seeded
    const administrator = users.administrator

    // Completes its details, from the revision they read
    const changed = await patch(administrator, '"1"', {
      attributes: {
        creationDate: '2026-01-05',
        modificationDate: '2026-10-30',
        validFromDate: '2026-01-05'
      },
      relationships: {
        creator: link('people', personIds.creator),
        informationAsset: link('informationAssets', records.informationAsset)
      }
    })
    expect(changed.statusCode).toBe(200)
    await expectResponseToMatchOpenApi(changed, {
      method: 'PATCH',
      path: '/v1/data-assets/{dataAssetIdentifier}'
    })

    // Completes its distribution
    const stored = await server.db
      .collection(collectionNames.dataAssets)
      .findOne({ identifier: IDENTIFIER })
    const [distribution] = stored.distributions
    const distributionChanged = await send({
      method: 'PATCH',
      url: `/v1/data-assets/${IDENTIFIER}/distributions/${distribution._id.toHexString()}`,
      as: administrator,
      headers: { 'if-match': changed.headers.etag },
      payload: {
        data: {
          type: 'distributions',
          id: distribution._id.toHexString(),
          relationships: {
            licence: link('licences', 'OGL'),
            authenticationMethod: link('authenticationMethods', 'OAUTH2')
          }
        }
      }
    })
    expect(distributionChanged.statusCode).toBe(200)

    // Assigns people
    let etag = distributionChanged.headers.etag
    for (const [personId, roleCode] of [
      [personIds.owner, 'DATA_OWNER'],
      [personIds.steward, 'DATA_STEWARD']
    ]) {
      const assigned = await send({
        ...governanceOperations.addAssignment,
        url: `/v1/data-assets/${IDENTIFIER}/governance-assignments`,
        as: administrator,
        headers: { 'if-match': etag },
        payload: newAssignmentDocument({ personId, roleCode })
      })
      expect(assigned.statusCode).toBe(201)
      etag = assigned.headers.etag
    }

    // Nothing is outstanding, so it publishes
    const published = await takeAction(
      send,
      publicationOperations.publish,
      IDENTIFIER,
      actionDocument('publications'),
      { as: administrator, ifMatch: etag }
    )
    expect(published.statusCode).toBe(201)
    const { data } = bodyOf(await read())
    expect(data.relationships.publicationState.data.id).toBe('PUBLISHED')
  })

  test('a catalogue administrator deletes it, with its change history, as any other Draft, and it is not added back', async () => {
    const response = await send({
      ...DELETE,
      url: `/v1/data-assets/${IDENTIFIER}`,
      as: users.administrator,
      headers: { 'if-match': '"1"' }
    })

    expect(response.statusCode).toBe(204)
    expect((await read()).statusCode).toBe(404)
    expect(
      await server.db
        .collection(collectionNames.dataAssetChanges)
        .countDocuments()
    ).toBe(0)
  })

  test('a catalogue administrator reads its change history, which has one entry, made by the service', async () => {
    const response = await send({
      ...publicationOperations.readChanges,
      url: addressOf(IDENTIFIER, 'changes'),
      as: users.administrator
    })

    expect(response.statusCode).toBe(200)
    await expectResponseToMatchOpenApi(
      response,
      publicationOperations.readChanges
    )
    expect(bodyOf(response).data).toEqual([
      expect.objectContaining({
        attributes: expect.objectContaining({
          changeTypeCode: 'CREATED',
          madeByRoleCode: 'SYSTEM',
          madeByName: null
        }),
        meta: expect.objectContaining({
          madeByDirectoryStatus: 'notApplicable'
        })
      })
    ])
  })

  test('a data steward can create their own data asset beside it, and it takes the next identifier', async () => {
    const response = await send({
      ...CREATE,
      url: '/v1/data-assets',
      as: users.steward,
      payload: {
        data: {
          type: 'dataAssets',
          attributes: {
            titleName: 'Example Data Asset Beside The Starting One',
            description: 'A made-up data asset'
          },
          relationships: {
            organisation: link('organisations', seeded.organisationId)
          }
        }
      }
    })

    expect(response.statusCode).toBe(201)
    expect(bodyOf(response).data.id).toBe('DA11112')
  })
})
