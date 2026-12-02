import { randomUUID } from 'node:crypto'

import { collectionNames } from '#/database/collection-names.js'
import { idFromText, newId } from '#/repositories/ids.js'
import { validDocument } from '#test/helpers/catalogue-documents.js'
import {
  CREATE,
  DELETE,
  LIST_ADDRESS,
  READ,
  auditEventsIn,
  captureStdout,
  day,
  insertDataAssets,
  resetDataAssets,
  seedOrganisationAndPeople,
  sender,
  startDataAssetServer,
  stopDataAssetServer,
  storedAssignment,
  storedDataAsset,
  users
} from '#test/helpers/data-assets.js'
import { never } from '#test/helpers/microsoft-graph-stub.js'
import { expectResponseToMatchOpenApi } from '#test/helpers/openapi.js'

vi.mock('@defra/hapi-auth-oidc', async () =>
  (await import('#test/helpers/web-identity.js')).hapiAuthOidcStandIn()
)

const PUBLISHED = 'DA2BCDE'
const RELATED = 'DA3CDEF'
const HIDDEN_RELATED = 'DA4DEFG'
const DRAFT = 'DA5EFGH'
const EXTERNAL = 'https://example.org/keeper-reports'
const ASSIGNMENTS_LINK = 'dataAssetGovernanceAssignments'

function bodyOf(response) {
  return JSON.parse(response.payload)
}

function codesOf(response) {
  return bodyOf(response).errors.map(({ code }) => code)
}

function addressOf(identifier, include) {
  return `${LIST_ADDRESS}/${identifier}${include ? `?include=${include}` : ''}`
}

function includedOfType(response, type) {
  return (bodyOf(response).included ?? []).filter(
    (resource) => resource.type === type
  )
}

function idsOf(resources) {
  return resources.map(({ id }) => id).sort()
}

describe('#data assets: read and visibility', () => {
  let server
  let stub
  let send
  let lines
  let organisationId
  let personIds
  // The records the published data asset links to
  let linked

  beforeAll(async () => {
    ;({ server, stub } = await startDataAssetServer())
    send = sender(server)
    ;({ organisationId, personIds } = await seedOrganisationAndPeople(
      server.db,
      stub
    ))
    linked = await insertLinkedRecords()
  })

  beforeEach(async () => {
    await resetDataAssets(server.db)
    await insertDataAssets(server.db, ...catalogue())
    lines = captureStdout()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    stub.graph = 'ok'
  })

  afterAll(async () => {
    await stopDataAssetServer(server)
  })

  async function insertLinkedRecords() {
    const records = {
      custodianOrganisation: {
        ...validDocument(collectionNames.organisations),
        name: 'Example Custodian Agency'
      },
      deliveryGroup: {
        ...validDocument(collectionNames.deliveryGroups),
        organisationId: idFromText(organisationId)
      },
      informationAsset: validDocument(collectionNames.informationAssets),
      keyword: validDocument(collectionNames.keywords),
      dataService: validDocument(collectionNames.dataServices)
    }
    await Promise.all(
      [
        [collectionNames.organisations, records.custodianOrganisation],
        [collectionNames.deliveryGroups, records.deliveryGroup],
        [collectionNames.informationAssets, records.informationAsset],
        [collectionNames.keywords, records.keyword],
        [collectionNames.dataServices, records.dataService]
      ].map(([name, document]) =>
        server.db.collection(name).insertOne(document)
      )
    )
    return Object.fromEntries(
      Object.entries(records).map(([name, { _id }]) => [name, _id])
    )
  }

  // A published data asset with everything a data asset can link to, a
  // published one it relates to, a draft it relates to that only another
  // steward manages, and the steward's own draft
  function catalogue() {
    const full = validDocument(collectionNames.dataAssets)

    return [
      {
        ...full,
        identifier: PUBLISHED,
        titleName: 'Example Published Movements',
        organisationId: idFromText(organisationId),
        publicationStateCode: 'PUBLISHED',
        creatorPersonId: idFromText(personIds.creator),
        lastReviewedByPersonId: idFromText(personIds.steward),
        approvedByPersonId: idFromText(personIds.administrator),
        deliveryGroupId: linked.deliveryGroup,
        informationAssetId: linked.informationAsset,
        keywordIds: [linked.keyword],
        governanceAssignments: [
          storedAssignment(personIds.owner, 'DATA_OWNER'),
          storedAssignment(personIds.steward, 'DATA_STEWARD'),
          storedAssignment(personIds.otherSteward, 'DATA_STEWARD', {
            from: '2025-01-01',
            to: '2025-12-31'
          }),
          storedAssignment(personIds.administratorAndSteward, 'DATA_STEWARD', {
            from: '2099-01-01'
          }),
          storedAssignment(personIds.creator, 'DATA_STEWARD', {
            withdrawn: true
          })
        ],
        custodians: [
          {
            _id: newId(),
            organisationId: linked.custodianOrganisation,
            effectiveFromDate: day('2026-01-01')
          },
          {
            _id: newId(),
            organisationId: idFromText(organisationId),
            effectiveFromDate: day('2025-01-01'),
            effectiveToDate: day('2025-12-31')
          }
        ],
        distributions: [
          {
            ...full.distributions[0],
            dataServiceId: linked.dataService
          }
        ],
        relationships: [
          relationship(RELATED, 'RELATED_TO'),
          relationship(HIDDEN_RELATED, 'DERIVED_FROM'),
          relationship(EXTERNAL, 'RELATED_TO')
        ]
      },
      storedDataAsset({ identifier: RELATED, organisationId }),
      storedDataAsset({
        identifier: HIDDEN_RELATED,
        organisationId,
        publicationStateCode: 'DRAFT',
        governanceAssignments: [
          storedAssignment(personIds.otherSteward, 'DATA_STEWARD')
        ]
      }),
      storedDataAsset({
        identifier: DRAFT,
        organisationId,
        publicationStateCode: 'DRAFT',
        governanceAssignments: [
          storedAssignment(personIds.steward, 'DATA_STEWARD'),
          storedAssignment(personIds.owner, 'DATA_OWNER')
        ]
      })
    ]
  }

  function relationship(targetResourceIdentifier, relationshipTypeCode) {
    return {
      _id: newId(),
      targetResourceIdentifier,
      relationshipTypeCode,
      description: 'An example relationship'
    }
  }

  // Makes the published data asset's creator someone whose name isn't in
  // the service's name cache yet, so reading it calls Microsoft Graph
  async function uncachedCreator() {
    const creator = {
      ...validDocument(collectionNames.people),
      entraObjectId: randomUUID(),
      organisationId: idFromText(organisationId)
    }
    await server.db.collection(collectionNames.people).insertOne(creator)
    stub.addUser(creator.entraObjectId, 'Example Uncached Creator')
    await server.db
      .collection(collectionNames.dataAssets)
      .updateOne(
        { identifier: PUBLISHED },
        { $set: { creatorPersonId: creator._id } }
      )
    stub.graphCalls.length = 0
    return creator
  }

  function read(as, identifier, { include, headers } = {}) {
    return send({
      ...READ,
      url: addressOf(identifier, include),
      as,
      headers
    })
  }

  async function readOk(as, identifier, options) {
    const response = await read(as, identifier, options)
    expect(response.statusCode).toBe(200)
    await expectResponseToMatchOpenApi(response, READ)
    return response
  }

  describe('S05: Find a Data Asset by its identifier', () => {
    test('a catalogue user reads a published data asset, with only its current responsibilities and no approver (A4)', async () => {
      const response = await readOk(users.catalogueUser, PUBLISHED)
      const { data } = bodyOf(response)

      expect(response.headers.etag).toBe('"1"')
      expect(data.id).toBe(PUBLISHED)
      expect(data.attributes).toEqual(
        expect.objectContaining({
          titleName: 'Example Published Movements',
          creationDate: '2026-01-05',
          metadataDate: '2026-11-01'
        })
      )
      expect(data.relationships).not.toHaveProperty('approvedBy')
      expect(data.relationships.governanceAssignments.data).toHaveLength(2)
      expect(data.relationships.custodians.data).toHaveLength(1)
      expect(data.meta.permissions).toEqual({
        canManage: false,
        canAssignRoles: false,
        canPublish: false,
        canDeprecate: false,
        canRetire: false,
        canDelete: false
      })
    })

    test('A3: a catalogue user gets no relationship to a data asset they can’t see, so its identifier never leaks', async () => {
      const response = await readOk(users.catalogueUser, PUBLISHED, {
        include: 'dataAssetRelationships.target'
      })

      const relationships = includedOfType(response, 'dataAssetRelationships')
      expect(
        relationships.map(
          ({ attributes }) => attributes.targetResourceIdentifier
        )
      ).toEqual([RELATED, EXTERNAL])
      expect(idsOf(includedOfType(response, 'dataAssets'))).toEqual([RELATED])
      expect(response.payload).not.toContain(HIDDEN_RELATED)
    })

    test('its managers get every relationship, and a target they can’t see as its identifier only', async () => {
      const response = await readOk(users.steward, PUBLISHED, {
        include: 'dataAssetRelationships.target'
      })

      expect(
        bodyOf(response).data.relationships.dataAssetRelationships.data
      ).toHaveLength(3)
      const hidden = includedOfType(response, 'dataAssetRelationships').find(
        ({ attributes }) =>
          attributes.targetResourceIdentifier === HIDDEN_RELATED
      )
      expect(hidden.relationships.target.data).toEqual({
        type: 'dataAssets',
        id: HIDDEN_RELATED
      })
      expect(idsOf(includedOfType(response, 'dataAssets'))).toEqual([RELATED])
    })

    test('its managers get the approver, and previous, future and withdrawn assignments and custodianships (A4)', async () => {
      const response = await readOk(users.steward, PUBLISHED)
      const { relationships, meta } = bodyOf(response).data

      expect(relationships.approvedBy.data).toEqual({
        type: 'people',
        id: personIds.administrator
      })
      expect(relationships.governanceAssignments.data).toHaveLength(5)
      expect(relationships.custodians.data).toHaveLength(2)
      expect(meta.permissions).toEqual(
        expect.objectContaining({
          canManage: true,
          canDeprecate: true,
          canDelete: false
        })
      )
    })

    test('a deprecated data asset can still be read by everyone', async () => {
      await server.db
        .collection(collectionNames.dataAssets)
        .updateOne(
          { identifier: RELATED },
          { $set: { publicationStateCode: 'DEPRECATED' } }
        )

      await readOk(users.catalogueUser, RELATED)
    })

    test('a 304 reads no one’s name from Entra ID and records no one as provided', async () => {
      await uncachedCreator()

      const response = await read(users.catalogueUser, PUBLISHED, {
        include: 'creator',
        headers: { 'if-none-match': '"1"' }
      })

      expect(response.statusCode).toBe(304)
      expect(response.payload).toBe('')
      expect(stub.graphCalls).toEqual([])
      expect(auditEventsIn(lines)).toEqual([])
    })

    test('sends the data asset, with people, to an If-None-Match that doesn’t hold its revision', async () => {
      await uncachedCreator()

      const response = await readOk(users.catalogueUser, PUBLISHED, {
        include: 'creator',
        headers: { 'if-none-match': '"0"' }
      })

      expect(bodyOf(response).data.id).toBe(PUBLISHED)
      expect(stub.graphCalls).toHaveLength(1)
      expect(auditEventsIn(lines).map(({ event }) => event.action)).toEqual([
        'data-asset-read'
      ])
    })

    test('answers HEAD with its ETag, without reading anyone’s name or recording anyone as provided', async () => {
      await uncachedCreator()

      const response = await send({
        method: 'HEAD',
        url: addressOf(PUBLISHED, 'creator'),
        as: users.catalogueUser
      })

      expect(response.statusCode).toBe(200)
      expect(response.headers.etag).toBe('"1"')
      expect(response.payload).toBe('')
      expect(stub.graphCalls).toEqual([])
      expect(auditEventsIn(lines)).toEqual([])
    })

    test.each([
      ['a draft the user doesn’t manage', DRAFT, undefined, 404],
      [
        'include=approvedBy from someone who doesn’t manage it',
        PUBLISHED,
        'approvedBy',
        400
      ]
    ])(
      'answers HEAD for %s as it answers GET: %s',
      async (_scenario, identifier, include, status) => {
        const response = await send({
          method: 'HEAD',
          url: addressOf(identifier, include),
          as: users.catalogueUser
        })

        expect(response.statusCode).toBe(status)
        expect(response.headers.etag).toBeUndefined()
      }
    )

    test('answers 304 to If-None-Match with its current ETag', async () => {
      const response = await read(users.catalogueUser, PUBLISHED, {
        headers: { 'if-none-match': '"1"' }
      })

      expect(response.statusCode).toBe(304)
      await expectResponseToMatchOpenApi(response, READ)
      expect(response.headers.etag).toBe('"1"')
    })
  })

  describe('S11: visibility', () => {
    test.each([
      ['a catalogue user', users.catalogueUser, 404],
      ['a data steward who isn’t its Data Steward', users.otherSteward, 404],
      [
        'its Data Owner, even with the DataSteward role (Q40)',
        users.owner,
        404
      ],
      ['its current Data Steward', users.steward, 200],
      ['a catalogue administrator', users.administrator, 200]
    ])('a draft read by %s: %s', async (_scenario, as, status) => {
      const response = await read(as, DRAFT)

      expect(response.statusCode).toBe(status)
      await expectResponseToMatchOpenApi(response, READ)
    })

    test('a retired data asset is hidden from catalogue users, and read by its managers', async () => {
      await server.db
        .collection(collectionNames.dataAssets)
        .updateOne(
          { identifier: DRAFT },
          { $set: { publicationStateCode: 'RETIRED' } }
        )

      expect((await read(users.catalogueUser, DRAFT)).statusCode).toBe(404)
      expect((await read(users.steward, DRAFT)).statusCode).toBe(200)
    })

    test.each([
      ['ended', { to: '2026-01-31' }],
      ['withdrawn (BQ13)', { withdrawn: true }]
    ])(
      'a former Data Steward whose assignment was %s can no longer see the draft',
      async (_scenario, period) => {
        await server.db.collection(collectionNames.dataAssets).updateOne(
          { identifier: DRAFT },
          {
            $set: {
              governanceAssignments: [
                storedAssignment(personIds.steward, 'DATA_STEWARD', period)
              ]
            }
          }
        )

        expect((await read(users.steward, DRAFT)).statusCode).toBe(404)
      }
    )

    test('a hidden draft and an unknown identifier get the same 404', async () => {
      const hidden = await read(users.catalogueUser, DRAFT)
      const unknown = await read(users.catalogueUser, 'DAZZZZZ')

      expect(hidden.statusCode).toBe(404)
      expect(hidden.payload).toBe(unknown.payload)
      expect(codesOf(hidden)).toEqual(['NOT_FOUND'])
    })

    test.each([
      ['an L', 'DA1111L'],
      ['an I', 'DA1111I'],
      ['lower case', 'da11111'],
      ['too short', 'DA1111'],
      ['too long', 'DA111111'],
      ['no prefix', '1111111']
    ])(
      'an identifier with %s gets 404 NOT_FOUND',
      async (_scenario, identifier) => {
        const response = await read(users.administrator, identifier)

        expect(response.statusCode).toBe(404)
        await expectResponseToMatchOpenApi(response, READ)
        expect(codesOf(response)).toEqual(['NOT_FOUND'])
      }
    )

    test('a hidden draft gets 404 before If-None-Match or include are looked at', async () => {
      const response = await read(users.catalogueUser, DRAFT, {
        include: 'approvedBy',
        headers: { 'if-none-match': '"1"' }
      })

      expect(response.statusCode).toBe(404)
    })
  })

  describe('A4: people by role, with names from Microsoft Entra ID', () => {
    const PEOPLE_INCLUDE = 'creator,lastReviewedBy,governanceAssignments.person'

    test('a catalogue user gets the current Data Owner and Data Stewards’ names, email addresses and organisations, and the creator’s name only', async () => {
      const response = await readOk(users.catalogueUser, PUBLISHED, {
        include: PEOPLE_INCLUDE
      })
      const people = includedOfType(response, 'people')

      expect(people).toHaveLength(3)
      expect(people).toEqual(
        expect.arrayContaining([
          {
            type: 'people',
            id: personIds.owner,
            attributes: {
              name: users.owner.name,
              emailAddressReference: users.owner.email
            },
            relationships: {
              organisation: {
                data: { type: 'organisations', id: organisationId }
              }
            },
            meta: { directoryStatus: 'found' }
          },
          {
            type: 'people',
            id: personIds.creator,
            attributes: { name: users.creator.name },
            meta: { directoryStatus: 'found' }
          }
        ])
      )
      // The steward is also the last reviewer, and is returned once, with
      // their contact details
      expect(
        people.find(({ id }) => id === personIds.steward).attributes
      ).toEqual({
        name: users.steward.name,
        emailAddressReference: users.steward.email
      })
      expect(idsOf(includedOfType(response, ASSIGNMENTS_LINK))).toHaveLength(2)
      expect(response.payload).not.toContain(users.otherSteward.name)
    })

    test('records who received people’s details, and whose, in the audit stream', async () => {
      await readOk(users.catalogueUser, PUBLISHED, { include: PEOPLE_INCLUDE })

      expect(auditEventsIn(lines)).toEqual([
        expect.objectContaining({
          msg: 'Personal data provided',
          event: expect.objectContaining({ action: 'data-asset-read' }),
          user: { id: users.catalogueUser.oid },
          people: {
            ids: expect.arrayContaining([
              personIds.owner,
              personIds.steward,
              personIds.creator
            ])
          }
        })
      ])
      expect(JSON.stringify(auditEventsIn(lines))).not.toContain(
        users.owner.email
      )
    })

    test('its managers get every assigned person as the people API shows them, and only administrators get Entra Object IDs', async () => {
      const forSteward = await readOk(users.steward, PUBLISHED, {
        include: `${PEOPLE_INCLUDE},approvedBy`
      })
      const forAdministrator = await readOk(users.administrator, PUBLISHED, {
        include: 'approvedBy'
      })

      const people = includedOfType(forSteward, 'people')
      expect(idsOf(people)).toEqual(
        [
          personIds.owner,
          personIds.steward,
          personIds.otherSteward,
          personIds.administratorAndSteward,
          personIds.creator,
          personIds.administrator
        ].sort()
      )
      expect(people.every(({ links }) => links.self)).toBe(true)
      expect(people[0].attributes).not.toHaveProperty('entraObjectId')
      expect(includedOfType(forAdministrator, 'people')).toEqual([
        expect.objectContaining({
          id: personIds.administrator,
          attributes: expect.objectContaining({
            entraObjectId: users.administrator.oid
          })
        })
      ])
    })

    test.each([
      ['a catalogue user', users.catalogueUser],
      ['a data steward who doesn’t manage it', users.otherSteward]
    ])(
      'include=approvedBy from %s gets 400 INVALID_QUERY_PARAMETER',
      async (_scenario, as) => {
        const response = await read(as, PUBLISHED, { include: 'approvedBy' })

        expect(response.statusCode).toBe(400)
        await expectResponseToMatchOpenApi(response, READ)
        expect(bodyOf(response).errors).toEqual([
          expect.objectContaining({
            code: 'INVALID_QUERY_PARAMETER',
            source: { parameter: 'include' }
          })
        ])
        // The UI never asks for it, so it's a security event
        expect(auditEventsIn(lines)).toEqual([
          expect.objectContaining({
            event: expect.objectContaining({
              reason: 'ERR_INCLUDE_NOT_ALLOWED'
            }),
            user: { id: as.oid }
          })
        ])
      }
    )

    test('shows people without names when Microsoft Entra ID can’t be reached, and records no one as provided', async () => {
      await uncachedCreator()
      stub.graph = never

      const response = await readOk(users.catalogueUser, PUBLISHED, {
        include: 'creator'
      })

      expect(includedOfType(response, 'people')).toEqual([
        expect.objectContaining({
          attributes: { name: null },
          meta: { directoryStatus: 'unavailable' }
        })
      ])
      expect(auditEventsIn(lines)).toEqual([])
    })
  })

  describe('include', () => {
    test('adds every related record asked for, once, with the items it passes through', async () => {
      const response = await readOk(users.steward, PUBLISHED, {
        include: [
          'organisation',
          'deliveryGroup',
          'informationAsset',
          'keywords',
          'distributions.dataService',
          'custodians.organisation',
          'dataAssetRelationships'
        ].join(',')
      })

      expect(idsOf(includedOfType(response, 'organisations'))).toEqual(
        [organisationId, linked.custodianOrganisation.toHexString()].sort()
      )
      for (const type of [
        'deliveryGroups',
        'informationAssets',
        'keywords',
        'distributions',
        'dataServices'
      ]) {
        expect(includedOfType(response, type), type).toHaveLength(1)
      }
      expect(includedOfType(response, 'dataAssetCustodians')).toHaveLength(2)
      expect(includedOfType(response, 'dataAssetRelationships')).toHaveLength(3)
      expect(auditEventsIn(lines)).toEqual([])
    })

    test('adds its distributions and assignments on their own, as this user may see them', async () => {
      const response = await readOk(users.catalogueUser, PUBLISHED, {
        include: 'distributions,governanceAssignments'
      })

      expect(includedOfType(response, 'distributions')).toHaveLength(1)
      expect(includedOfType(response, ASSIGNMENTS_LINK)).toHaveLength(2)
      expect(includedOfType(response, 'people')).toEqual([])
    })

    test('includes nothing for a link the data asset doesn’t have', async () => {
      const response = await readOk(users.steward, DRAFT, {
        include: 'deliveryGroup,creator,keywords,custodians'
      })

      expect(bodyOf(response).included).toEqual([])
    })

    test('an include path that isn’t on the allow-list gets 400 INVALID_QUERY_PARAMETER', async () => {
      const response = await read(users.steward, PUBLISHED, {
        include: 'organisation,keepers'
      })

      expect(response.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(response, READ)
      expect(codesOf(response)).toEqual(['INVALID_QUERY_PARAMETER'])
    })
  })

  describe('authorisation on every data asset route', () => {
    const NO_TOKEN = null
    const noCatalogueRole = { oid: users.catalogueUser.oid, roles: [] }

    async function createAs(as) {
      return send({
        ...CREATE,
        url: LIST_ADDRESS,
        as,
        payload: {
          data: {
            type: 'dataAssets',
            attributes: { titleName: 'Example New', description: 'Example' },
            relationships: {
              organisation: {
                data: { type: 'organisations', id: organisationId }
              }
            }
          }
        }
      })
    }

    function deleteAs(as, identifier) {
      return send({
        ...DELETE,
        url: addressOf(identifier),
        as,
        headers: { 'if-match': '"1"' }
      })
    }

    test.each([
      ['no token', NO_TOKEN, 401, undefined],
      ['no catalogue role', noCatalogueRole, 403, 'FORBIDDEN'],
      ['only the DataOwner role (BQ9)', users.dataOwnerOnly, 403, 'FORBIDDEN'],
      ['the wrong role', users.catalogueUser, 403, 'DATA_STEWARD_ONLY'],
      ['a data steward', users.steward, 201, undefined]
    ])(
      'creating a data asset with %s: %s',
      async (_scenario, as, status, code) => {
        const response = await createAs(as)

        expect(response.statusCode).toBe(status)
        await expectResponseToMatchOpenApi(response, CREATE)
        if (code) {
          expect(codesOf(response)).toEqual([code])
        }
      }
    )

    test.each([
      ['no token', NO_TOKEN, PUBLISHED, 401],
      ['no catalogue role', noCatalogueRole, PUBLISHED, 403],
      ['only the DataOwner role (BQ9)', users.dataOwnerOnly, PUBLISHED, 403],
      ['a catalogue user, visible', users.catalogueUser, PUBLISHED, 200],
      ['a catalogue user, hidden', users.catalogueUser, DRAFT, 404],
      ['not a manager, hidden', users.otherSteward, DRAFT, 404],
      ['a manager, hidden from others', users.steward, DRAFT, 200]
    ])(
      'reading a data asset with %s: %s',
      async (_scenario, as, identifier, status) => {
        const response = await read(as, identifier)

        expect(response.statusCode).toBe(status)
        await expectResponseToMatchOpenApi(response, READ)
      }
    )

    test.each([
      ['no token', NO_TOKEN, DRAFT, 401, undefined],
      ['no catalogue role', noCatalogueRole, DRAFT, 403, 'FORBIDDEN'],
      [
        'only the DataOwner role (BQ9)',
        users.dataOwnerOnly,
        DRAFT,
        403,
        'FORBIDDEN'
      ],
      ['the wrong role', users.catalogueUser, PUBLISHED, 403, 'FORBIDDEN'],
      [
        'not a manager, visible',
        users.otherSteward,
        PUBLISHED,
        403,
        'FORBIDDEN'
      ],
      ['not a manager, hidden', users.otherSteward, DRAFT, 404, 'NOT_FOUND'],
      [
        'its Data Owner, not a manager (Q40)',
        users.owner,
        DRAFT,
        404,
        'NOT_FOUND'
      ],
      ['a manager', users.steward, DRAFT, 204, undefined]
    ])(
      'deleting a data asset with %s: %s',
      async (_scenario, as, identifier, status, code) => {
        const response = await deleteAs(as, identifier)

        expect(response.statusCode).toBe(status)
        await expectResponseToMatchOpenApi(response, DELETE)
        if (code) {
          expect(codesOf(response)).toEqual([code])
        }
      }
    )
  })
})

describe('#data assets: limits and logs', () => {
  test('limits how often each user reads data assets, as reading people is: 429 TOO_MANY_REQUESTS with Retry-After', async () => {
    const { server } = await startDataAssetServer({
      RATE_LIMIT_SEARCHES_PER_MINUTE: '2'
    })
    const send = sender(server)

    try {
      const url = addressOf('DA11111')
      await send({ ...READ, url, as: users.catalogueUser })
      await send({ ...READ, url, as: users.catalogueUser })
      const third = await send({ ...READ, url, as: users.catalogueUser })

      expect(third.statusCode).toBe(429)
      await expectResponseToMatchOpenApi(third, READ)
      expect(third.headers['retry-after']).toMatch(/^\d+$/)
    } finally {
      await stopDataAssetServer(server)
    }
  })

  test('BD18: still writes the audit event for a new data asset with LOG_LEVEL silent', async () => {
    const { server, stub } = await startDataAssetServer({ LOG_LEVEL: 'silent' })
    const send = sender(server)

    try {
      const { organisationId } = await seedOrganisationAndPeople(
        server.db,
        stub
      )
      const lines = captureStdout()

      const response = await send({
        ...CREATE,
        url: LIST_ADDRESS,
        as: users.steward,
        payload: {
          data: {
            type: 'dataAssets',
            attributes: { titleName: 'Example', description: 'Example' },
            relationships: {
              organisation: {
                data: { type: 'organisations', id: organisationId }
              }
            }
          }
        }
      })

      expect(response.statusCode).toBe(201)
      expect(lines.map((line) => JSON.parse(line)['log.level'])).toEqual([
        'audit'
      ])
      expect(auditEventsIn(lines)[0].event.action).toBe('data-asset-created')
    } finally {
      vi.restoreAllMocks()
      await stopDataAssetServer(server)
    }
  })
})
