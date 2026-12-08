import { ClientSession, Collection, MongoServerError } from 'mongodb'

import { collectionNames } from '#/database/collection-names.js'
import { DATA_ASSET_IDENTIFIER_SEQUENCE } from '#/database/identifier-sequence.js'
import { LAST_IDENTIFIER_POSITION } from '#/domain/identifiers.js'
import { todayInLondon } from '#/repositories/business-dates.js'
import { idFromText } from '#/repositories/ids.js'
import {
  CREATE,
  DELETE,
  LIST_ADDRESS,
  READ,
  auditEventsIn,
  captureStdout,
  day,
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

const TITLE_POINTER = '/data/attributes/titleName'
const DESCRIPTION_POINTER = '/data/attributes/description'
const ORGANISATION_POINTER = '/data/relationships/organisation'
const UNKNOWN_ORGANISATION_ID = '00000000-0000-4000-8000-0000000000ff'
const UNKNOWN_COMMIT_RESULT = 'UnknownTransactionCommitResult'

function bodyOf(response) {
  return JSON.parse(response.payload)
}

function codesOf(response) {
  return bodyOf(response).errors.map(({ code }) => code)
}

function addressOf(identifier) {
  return `${LIST_ADDRESS}/${identifier}`
}

function newDataAsset(organisationId, attributes = {}, data = {}) {
  return {
    data: {
      type: 'dataAssets',
      attributes: {
        titleName: 'Example Animal Movements',
        description: 'Example movements of cattle between holdings',
        ...attributes
      },
      relationships: {
        organisation: { data: { type: 'organisations', id: organisationId } }
      },
      ...data
    }
  }
}

// An error MongoDB gives when it can't say whether a commit was saved
// MongoDB's code for an operation that ran out of time, after which the
// driver stops retrying a commit
const MAX_TIME_MS_EXPIRED = 50

function unknownCommitOutcome() {
  return new MongoServerError({
    message: 'Example: the commit outcome is unknown',
    code: MAX_TIME_MS_EXPIRED,
    codeName: 'MaxTimeMSExpired',
    errorLabels: [UNKNOWN_COMMIT_RESULT]
  })
}

describe('#data assets: create and delete', () => {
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
    lines = captureStdout()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await stopDataAssetServer(server)
  })

  function create(as, payload = newDataAsset(organisationId)) {
    return send({ ...CREATE, url: LIST_ADDRESS, as, payload })
  }

  async function created(as = users.steward, attributes = {}) {
    const response = await create(as, newDataAsset(organisationId, attributes))
    expect(response.statusCode).toBe(201)
    await expectResponseToMatchOpenApi(response, CREATE)
    return bodyOf(response).data
  }

  function remove(as, identifier, ifMatch = '"1"') {
    return send({
      ...DELETE,
      url: addressOf(identifier),
      as,
      headers: ifMatch === null ? {} : { 'if-match': ifMatch }
    })
  }

  function count(collectionName) {
    return server.db.collection(collectionName).countDocuments({})
  }

  async function lastIssuedNumber() {
    const sequence = await server.db
      .collection(collectionNames.identifierSequences)
      .findOne({ name: DATA_ASSET_IDENTIFIER_SEQUENCE })
    return sequence.lastIssuedNumber
  }

  describe('S05: Create a Data Asset', () => {
    test('Create a Data Asset: saved as a draft with the next identifier, a review frequency of 12, today’s Metadata Date, and its creator as its current Data Steward from today', async () => {
      const today = todayInLondon(new Date()).toISOString().slice(0, 10)

      const response = await create(users.steward)

      expect(response.statusCode).toBe(201)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(response.headers.location).toBe('/v1/data-assets/DA11111')
      expect(response.headers.etag).toBe('"1"')
      const { data } = bodyOf(response)
      expect(data).toEqual({
        type: 'dataAssets',
        id: 'DA11111',
        attributes: {
          titleName: 'Example Animal Movements',
          description: 'Example movements of cattle between holdings',
          metadataDate: today,
          reviewFrequencyMonthQuantity: 12
        },
        relationships: {
          organisation: { data: { type: 'organisations', id: organisationId } },
          publicationState: {
            data: { type: 'publicationStates', id: 'DRAFT' }
          },
          governanceAssignments: {
            data: [
              {
                type: 'dataAssetGovernanceAssignments',
                id: expect.any(String)
              }
            ]
          }
        },
        links: { self: '/v1/data-assets/DA11111' },
        meta: {
          systemCreatedDateTime: expect.any(String),
          systemUpdatedDateTime: expect.any(String),
          systemRevisionNumber: 1,
          permissions: {
            canManage: true,
            canAssignRoles: false,
            canPublish: true,
            canDeprecate: false,
            canRetire: true,
            canDelete: true
          }
        }
      })

      const stored = await server.db
        .collection(collectionNames.dataAssets)
        .findOne({ identifier: 'DA11111' })
      expect(stored.governanceAssignments).toEqual([
        {
          _id: expect.anything(),
          personId: idFromText(personIds.steward),
          governanceRoleCode: 'DATA_STEWARD',
          effectiveFromDate: todayInLondon(new Date())
        }
      ])
      expect(stored.systemCreatedByUserId).toBe(users.steward.oid)
      expect(stored.systemSearchTitleWords).toEqual([
        'example',
        'animal',
        'movements'
      ])
    })

    test('An Organisation can own several Data Assets', async () => {
      const first = await created(users.steward, { titleName: 'Example one' })
      const second = await created(users.steward, { titleName: 'Example two' })

      expect(second.id).not.toBe(first.id)
      const owned = await server.db
        .collection(collectionNames.dataAssets)
        .find({ identifier: { $in: [first.id, second.id] } })
        .toArray()
      expect(owned).toHaveLength(2)
      expect(owned.map((asset) => String(asset.organisationId))).toEqual([
        String(idFromText(organisationId)),
        String(idFromText(organisationId))
      ])
    })

    test('S11: a Data Asset starts as a draft its creator can read and catalogue users can’t', async () => {
      const { id } = await created()

      const forCreator = await send({
        ...READ,
        url: addressOf(id),
        as: users.steward
      })
      const forReader = await send({
        ...READ,
        url: addressOf(id),
        as: users.catalogueUser
      })

      expect(forCreator.statusCode).toBe(200)
      expect(forReader.statusCode).toBe(404)
      await expectResponseToMatchOpenApi(forReader, READ)
    })

    test('A9: the change history gets a CREATED entry with who made it, the role they acted in, when, and the full values', async () => {
      const { id } = await created(users.steward)

      const stored = await server.db
        .collection(collectionNames.dataAssets)
        .findOne({ identifier: id })
      const entries = await server.db
        .collection(collectionNames.dataAssetChanges)
        .find({ dataAssetId: stored._id })
        .toArray()

      expect(entries).toEqual([
        {
          _id: expect.anything(),
          dataAssetId: stored._id,
          changeTypeCode: 'CREATED',
          madeByRoleCode: 'DATA_STEWARD',
          attributeChanges: [
            {
              attributeName: 'titleName',
              previousValue: null,
              newValue: 'Example Animal Movements'
            },
            {
              attributeName: 'description',
              previousValue: null,
              newValue: 'Example movements of cattle between holdings'
            },
            {
              attributeName: 'organisation',
              previousValue: null,
              newValue: idFromText(organisationId)
            }
          ],
          itemChanges: [
            {
              memberName: 'governanceAssignments',
              changeKindCode: 'ADDED',
              itemId: stored.governanceAssignments[0]._id,
              personId: idFromText(personIds.steward),
              governanceRoleCode: 'DATA_STEWARD',
              effectiveFromDate: todayInLondon(new Date())
            }
          ],
          systemCreatedDateTime: stored.systemCreatedDateTime,
          systemCreatedByUserId: users.steward.oid
        }
      ])
    })

    test('A10: a catalogue administrator who also holds DataSteward creates one, acting as a data steward', async () => {
      const { id } = await created(users.administratorAndSteward)

      const entry = await server.db
        .collection(collectionNames.dataAssetChanges)
        .findOne({})
      expect(id).toBe('DA11111')
      expect(entry.madeByRoleCode).toBe('DATA_STEWARD')
    })

    test('sends one audit event and logs one line, with the identifier and the changed member names, never the title', async () => {
      await created(users.steward, { titleName: 'Private Looking Title' })

      expect(auditEventsIn(lines)).toEqual([
        expect.objectContaining({
          event: {
            category: ['database'],
            type: ['change'],
            action: 'data-asset-created',
            outcome: 'success'
          },
          user: { id: users.steward.oid, roles: ['DATA_STEWARD'] },
          dataAsset: { id: 'DA11111' },
          change: {
            memberNames: [
              'titleName',
              'description',
              'organisation',
              'governanceAssignments'
            ]
          }
        })
      ])
      expect(logLinesIn(lines, 'Data asset created')).toEqual([
        expect.objectContaining({ dataAsset: { id: 'DA11111' } })
      ])
      expect(lines.join('\n')).not.toMatch(/Private Looking/)
    })
  })

  describe('S05: Data Asset Identifiers', () => {
    test('are issued in sequence, from DA11111', async () => {
      const identifiers = []
      for (let number = 1; number <= 3; number++) {
        identifiers.push(
          (await created(users.steward, { titleName: `Example ${number}` })).id
        )
      }

      expect(identifiers).toEqual(['DA11111', 'DA11112', 'DA11113'])
    })

    test('2 data stewards creating at the same moment get different identifiers', async () => {
      const responses = await Promise.all(
        Array.from({ length: 10 }, (_value, number) =>
          create(
            number % 2 === 0 ? users.steward : users.otherSteward,
            newDataAsset(organisationId, { titleName: `Example ${number}` })
          )
        )
      )

      expect(responses.map(({ statusCode }) => statusCode)).toEqual(
        Array(10).fill(201)
      )
      const identifiers = responses.map((response) => bodyOf(response).data.id)
      expect(new Set(identifiers).size).toBe(10)
      expect(identifiers.toSorted()).toEqual([
        'DA11111',
        'DA11112',
        'DA11113',
        'DA11114',
        'DA11115',
        'DA11116',
        'DA11117',
        'DA11118',
        'DA11119',
        'DA1111A'
      ])
    })

    test('the last identifier is DAZZZZZ, and then no Data Asset Identifiers remain', async () => {
      await resetDataAssets(server.db, LAST_IDENTIFIER_POSITION - 1)

      const last = await created(users.steward, { titleName: 'Example last' })
      const response = await create(
        users.steward,
        newDataAsset(organisationId, { titleName: 'Example one too many' })
      )

      expect(last.id).toBe('DAZZZZZ')
      expect(response.statusCode).toBe(409)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(bodyOf(response).errors).toEqual([
        {
          status: '409',
          code: 'IDENTIFIERS_EXHAUSTED',
          title: 'Identifiers exhausted',
          detail: 'No Data Asset Identifiers remain'
        }
      ])
      expect(await count(collectionNames.dataAssets)).toBe(1)
      expect(await lastIssuedNumber()).toBe(LAST_IDENTIFIER_POSITION)
    })

    test('Data Asset Identifiers are generated by the application: an id gets 403 IDENTIFIER_IS_GENERATED, and nothing is saved or issued', async () => {
      const response = await create(
        users.steward,
        newDataAsset(organisationId, {}, { id: 'DA11111' })
      )

      expect(response.statusCode).toBe(403)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(bodyOf(response).errors).toEqual([
        {
          status: '403',
          code: 'IDENTIFIER_IS_GENERATED',
          title: 'Identifier is generated',
          detail: 'Data Asset Identifiers are generated by the application',
          source: { pointer: '/data/id' }
        }
      ])
      expect(await count(collectionNames.dataAssets)).toBe(0)
      expect(await lastIssuedNumber()).toBe(-1)
    })

    test('a deleted draft’s identifier is never issued again', async () => {
      const first = await created(users.steward, { titleName: 'Example first' })
      expect((await remove(users.steward, first.id)).statusCode).toBe(204)

      const second = await created(users.steward, {
        titleName: 'Example second'
      })

      expect(first.id).toBe('DA11111')
      expect(second.id).toBe('DA11112')
    })
  })

  describe('S05: Reject a Data Asset that isn’t valid', () => {
    test('reports every missing or too long member at once, each pointing at its field, and saves nothing', async () => {
      const missing = await create(users.steward, {
        data: { type: 'dataAssets', attributes: {}, relationships: {} }
      })
      const tooLong = await create(
        users.steward,
        newDataAsset(organisationId, {
          titleName: 'x'.repeat(201),
          description: 'x'.repeat(2001)
        })
      )

      expect(missing.statusCode).toBe(400)
      await expectResponseToMatchOpenApi(missing, CREATE)
      expect(
        bodyOf(missing).errors.map(({ code, source }) => [code, source.pointer])
      ).toEqual([
        ['REQUIRED', TITLE_POINTER],
        ['REQUIRED', DESCRIPTION_POINTER],
        ['REQUIRED', ORGANISATION_POINTER]
      ])
      expect(
        bodyOf(tooLong).errors.map(({ code, source }) => [code, source.pointer])
      ).toEqual([
        ['TOO_LONG', TITLE_POINTER],
        ['TOO_LONG', DESCRIPTION_POINTER]
      ])
      expect(await count(collectionNames.dataAssets)).toBe(0)
      expect(await lastIssuedNumber()).toBe(-1)
    })

    test('the title name is already in use, ignoring case, in any publication state: 409 TITLE_NAME_IN_USE', async () => {
      await insertDataAssets(
        server.db,
        storedDataAsset({
          identifier: 'DA1ZZZZ',
          organisationId,
          publicationStateCode: 'RETIRED',
          titleName: 'Example Retired Movements'
        })
      )

      const response = await create(
        users.steward,
        newDataAsset(organisationId, { titleName: 'EXAMPLE retired movements' })
      )

      expect(response.statusCode).toBe(409)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(bodyOf(response).errors).toEqual([
        {
          status: '409',
          code: 'TITLE_NAME_IN_USE',
          title: 'Title name already in use',
          detail: 'The title name is already in use',
          source: { pointer: TITLE_POINTER }
        }
      ])
      expect(await lastIssuedNumber()).toBe(-1)
    })

    test('a title in use is reported once the request is otherwise valid', async () => {
      await created(users.steward, { titleName: 'Example Taken' })

      const missingDescription = await create(users.steward, {
        data: {
          type: 'dataAssets',
          attributes: { titleName: 'Example Taken' },
          relationships: newDataAsset(organisationId).data.relationships
        }
      })
      const unknownOrganisation = await create(
        users.steward,
        newDataAsset(UNKNOWN_ORGANISATION_ID, { titleName: 'Example Taken' })
      )

      expect(codesOf(missingDescription)).toEqual(['REQUIRED'])
      expect(codesOf(unknownOrganisation)).toEqual(['UNKNOWN_ORGANISATION'])
    })

    test('the same title taken by 2 creates at the same moment is saved once', async () => {
      const responses = await Promise.all(
        Array.from({ length: 4 }, () =>
          create(
            users.steward,
            newDataAsset(organisationId, { titleName: 'Example Race' })
          )
        )
      )

      const statuses = responses.map(({ statusCode }) => statusCode).sort()
      expect(statuses).toEqual([201, 409, 409, 409])
      expect(await count(collectionNames.dataAssets)).toBe(1)
    })

    test.each([
      ['an organisation that does not exist', UNKNOWN_ORGANISATION_ID],
      ['an organisation id that is not an internal ID', 'APHA']
    ])(
      'the Organisation does not exist: %s gets 404 UNKNOWN_ORGANISATION',
      async (_scenario, id) => {
        const response = await create(users.steward, newDataAsset(id))

        expect(response.statusCode).toBe(404)
        await expectResponseToMatchOpenApi(response, CREATE)
        expect(bodyOf(response).errors[0]).toEqual(
          expect.objectContaining({
            code: 'UNKNOWN_ORGANISATION',
            source: { pointer: ORGANISATION_POINTER }
          })
        )
      }
    )

    test('refuses every member only the service sets, each with its own 403, all at once', async () => {
      const response = await create(users.steward, {
        data: {
          type: 'dataAssets',
          attributes: {
            titleName: 'Example',
            description: 'Example',
            acceptanceDate: '2026-11-25',
            metadataDate: '2026-11-25',
            deletionDate: '2026-11-25'
          },
          relationships: {
            organisation: {
              data: { type: 'organisations', id: organisationId }
            },
            publicationState: {
              data: { type: 'publicationStates', id: 'PUBLISHED' }
            },
            governanceAssignments: { data: [] },
            distributions: { data: [] },
            custodians: { data: [] },
            dataAssetRelationships: { data: [] }
          }
        }
      })

      expect(response.statusCode).toBe(403)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(
        bodyOf(response).errors.map(({ code, source }) => [
          code,
          source.pointer
        ])
      ).toEqual([
        [
          'ACCEPTANCE_DATE_IS_SET_ON_PUBLISH',
          '/data/attributes/acceptanceDate'
        ],
        ['READ_ONLY', '/data/attributes/metadataDate'],
        ['READ_ONLY', '/data/attributes/deletionDate'],
        ['USE_PUBLISH', '/data/relationships/publicationState'],
        ['READ_ONLY', '/data/relationships/distributions'],
        ['READ_ONLY', '/data/relationships/governanceAssignments'],
        ['READ_ONLY', '/data/relationships/custodians'],
        ['READ_ONLY', '/data/relationships/dataAssetRelationships']
      ])
      expect(await count(collectionNames.dataAssets)).toBe(0)
    })

    test('a publication state other than PUBLISHED gets 403 USE_STATE_ACTIONS', async () => {
      const response = await create(
        users.steward,
        newDataAsset(
          organisationId,
          {},
          {
            relationships: {
              organisation: {
                data: { type: 'organisations', id: organisationId }
              },
              publicationState: {
                data: { type: 'publicationStates', id: 'RETIRED' }
              }
            }
          }
        )
      )

      expect(codesOf(response)).toEqual(['USE_STATE_ACTIONS'])
    })

    test('a body of another type gets 409 ID_MISMATCH, and an unknown member 400 UNKNOWN_MEMBER', async () => {
      const otherType = await create(
        users.steward,
        newDataAsset(organisationId, {}, { type: 'organisations' })
      )
      const unknownMember = await create(
        users.steward,
        newDataAsset(organisationId, { keeperName: 'Example' })
      )

      expect(otherType.statusCode).toBe(409)
      await expectResponseToMatchOpenApi(otherType, CREATE)
      expect(codesOf(otherType)).toEqual(['ID_MISMATCH'])
      expect(unknownMember.statusCode).toBe(400)
      expect(codesOf(unknownMember)).toEqual(['UNKNOWN_MEMBER'])
    })
  })

  describe('S05: Only a data steward creates a Data Asset', () => {
    test.each([
      ['a catalogue user', users.catalogueUser],
      [
        'a catalogue administrator without DataSteward (A10)',
        users.administrator
      ]
    ])(
      '%s gets 403 DATA_STEWARD_ONLY, even with a body that isn’t valid, and nothing is saved',
      async (_scenario, as) => {
        const response = await create(as, { data: { type: 'dataAssets' } })

        expect(response.statusCode).toBe(403)
        await expectResponseToMatchOpenApi(response, CREATE)
        expect(bodyOf(response).errors).toEqual([
          {
            status: '403',
            code: 'DATA_STEWARD_ONLY',
            title: 'Data steward only',
            detail: 'Only a data steward can create a Data Asset'
          }
        ])
        expect(await count(collectionNames.dataAssets)).toBe(0)
      }
    )

    test('BQ11: a data steward who is not a registered person gets 403 PERSON_NOT_REGISTERED', async () => {
      const response = await create(users.unregisteredSteward)

      expect(response.statusCode).toBe(403)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(codesOf(response)).toEqual(['PERSON_NOT_REGISTERED'])
      expect(await count(collectionNames.dataAssets)).toBe(0)
    })

    test('Q40, BQ9: a user with only the DataOwner role gets 403 FORBIDDEN', async () => {
      const response = await create(users.dataOwnerOnly)

      expect(response.statusCode).toBe(403)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(codesOf(response)).toEqual(['FORBIDDEN'])
    })

    test('the refusal is a security event, logged and sent to the audit stream with its code and the user’s ID only', async () => {
      await create(users.catalogueUser)

      expect(auditEventsIn(lines)).toEqual([
        expect.objectContaining({
          event: {
            category: ['web'],
            type: ['denied'],
            outcome: 'failure',
            reason: 'DATA_STEWARD_ONLY'
          },
          user: { id: users.catalogueUser.oid }
        })
      ])
    })
  })

  describe('S05: Delete a draft that has never been published', () => {
    test('its Data Steward deletes it with its change history: 204, and it’s gone', async () => {
      const { id } = await created(users.steward)

      const response = await remove(users.steward, id)

      expect(response.statusCode).toBe(204)
      await expectResponseToMatchOpenApi(response, DELETE)
      expect(await count(collectionNames.dataAssets)).toBe(0)
      expect(await count(collectionNames.dataAssetChanges)).toBe(0)
      const read = await send({
        ...READ,
        url: addressOf(id),
        as: users.steward
      })
      expect(read.statusCode).toBe(404)
    })

    test('a catalogue administrator deletes any draft, and the audit event says so', async () => {
      const { id } = await created(users.steward)

      const response = await remove(users.administrator, id)

      expect(response.statusCode).toBe(204)
      expect(auditEventsIn(lines)).toContainEqual(
        expect.objectContaining({
          event: expect.objectContaining({ action: 'data-asset-deleted' }),
          user: {
            id: users.administrator.oid,
            roles: ['CATALOGUE_ADMINISTRATOR']
          },
          dataAsset: { id }
        })
      )
    })

    test('a change without If-Match gets 428 REVISION_REQUIRED, and an old or wildcard one 412 REVISION_MISMATCH', async () => {
      const { id } = await created(users.steward)

      const withoutIfMatch = await remove(users.steward, id, null)
      const oldRevision = await remove(users.steward, id, '"2"')
      const wildcard = await remove(users.steward, id, '*')

      expect(withoutIfMatch.statusCode).toBe(428)
      await expectResponseToMatchOpenApi(withoutIfMatch, DELETE)
      expect(codesOf(withoutIfMatch)).toEqual(['REVISION_REQUIRED'])
      for (const response of [oldRevision, wildcard]) {
        expect(response.statusCode).toBe(412)
        await expectResponseToMatchOpenApi(response, DELETE)
        expect(codesOf(response)).toEqual(['REVISION_MISMATCH'])
      }
      expect(await count(collectionNames.dataAssets)).toBe(1)
    })

    test('someone who saved first since it was read gets 412, even though the check passed', async () => {
      const { id } = await created(users.steward)
      const original = Collection.prototype.deleteOne
      vi.spyOn(Collection.prototype, 'deleteOne').mockImplementation(
        async function (...args) {
          if (this.collectionName === collectionNames.dataAssets) {
            await this.updateOne(
              { identifier: id },
              { $inc: { systemRevisionNumber: 1 } }
            )
          }
          return original.apply(this, args)
        }
      )

      const response = await remove(users.steward, id)

      expect(response.statusCode).toBe(412)
      expect(await count(collectionNames.dataAssets)).toBe(1)
    })

    test.each([
      ['published', { publicationStateCode: 'PUBLISHED' }],
      ['deprecated', { publicationStateCode: 'DEPRECATED' }],
      [
        'a draft that was published before (it has an Acceptance Date)',
        { publicationStateCode: 'DRAFT', acceptanceDate: day('2026-09-01') }
      ]
    ])(
      'a data asset that is %s "can only be deprecated or retired": 409 PUBLISHED_CANNOT_BE_DELETED',
      async (_scenario, fields) => {
        await insertDataAssets(
          server.db,
          storedDataAsset({ identifier: 'DA2BCDE', organisationId, ...fields })
        )

        const response = await remove(users.administrator, 'DA2BCDE')

        expect(response.statusCode).toBe(409)
        await expectResponseToMatchOpenApi(response, DELETE)
        expect(codesOf(response)).toEqual(['PUBLISHED_CANNOT_BE_DELETED'])
        expect(await count(collectionNames.dataAssets)).toBe(1)
      }
    )

    test.each([
      ['retired', 'RETIRED', 'A retired data asset cannot be deleted'],
      [
        'in a state an administrator added (BQ12)',
        'UNDER_REVIEW',
        'A data asset in this publication state cannot be deleted'
      ]
    ])(
      'a data asset that is %s gets 409 INVALID_STATE_CHANGE',
      async (_scenario, publicationStateCode, detail) => {
        await insertDataAssets(
          server.db,
          storedDataAsset({
            identifier: 'DA2BCDE',
            organisationId,
            publicationStateCode
          })
        )

        const response = await remove(users.administrator, 'DA2BCDE')

        expect(response.statusCode).toBe(409)
        await expectResponseToMatchOpenApi(response, DELETE)
        expect(bodyOf(response).errors[0]).toEqual(
          expect.objectContaining({ code: 'INVALID_STATE_CHANGE', detail })
        )
      }
    )

    test('waits for its identifier’s lock, so a relationship to it can’t be added at the same moment (A6)', async () => {
      const { id } = await created(users.steward)
      const lock = await server.locker.lock(`data-asset-identifier:${id}`)
      setTimeout(() => lock.free(), 300)

      const response = await remove(users.steward, id)

      expect(response.statusCode).toBe(204)
      // The delete freed the lock
      const freed = await server.locker.lock(`data-asset-identifier:${id}`)
      expect(freed).toBeTruthy()
      await freed.free()
    })
  })

  describe('D42: a draft that others link to can’t be deleted', () => {
    async function linkingDataAsset(identifier, publicationStateCode, fields) {
      await insertDataAssets(
        server.db,
        storedDataAsset({
          identifier,
          organisationId,
          publicationStateCode,
          relationships: [
            {
              _id: idFromText('00000000-0000-4000-8000-000000000901'),
              targetResourceIdentifier: 'DA11111',
              relationshipTypeCode: 'REPLACED_BY'
            }
          ],
          ...fields
        })
      )
    }

    test('lists the linking data assets the user can see', async () => {
      await created(users.steward)
      await linkingDataAsset('DA2BCDE', 'PUBLISHED')

      const response = await remove(users.steward, 'DA11111')

      expect(response.statusCode).toBe(409)
      await expectResponseToMatchOpenApi(response, DELETE)
      expect(bodyOf(response).errors).toEqual([
        {
          status: '409',
          code: 'DRAFT_IS_LINKED',
          title: 'Draft is linked',
          detail:
            'Another data asset relates to this draft, so it cannot be deleted',
          meta: { dataAssetIdentifiers: ['DA2BCDE'], otherDataAssetCount: 0 }
        }
      ])
      expect(await count(collectionNames.dataAssets)).toBe(2)
    })

    test('A3: is refused even when the only data asset that links to it is one the user can’t see, counted as "a data asset you do not manage"', async () => {
      await created(users.steward)
      await linkingDataAsset('DA2BCDE', 'DRAFT', {
        governanceAssignments: [
          storedAssignment(personIds.otherSteward, 'DATA_STEWARD')
        ]
      })

      const response = await remove(users.steward, 'DA11111')

      expect(response.statusCode).toBe(409)
      expect(bodyOf(response).errors[0].meta).toEqual({
        dataAssetIdentifiers: [],
        otherDataAssetCount: 1
      })
      expect(await count(collectionNames.dataAssets)).toBe(2)
    })

    test('lists the ones the user can see in order, and counts the others', async () => {
      await created(users.steward)
      await linkingDataAsset('DA3CDEF', 'DEPRECATED')
      await linkingDataAsset('DA2BCDE', 'DRAFT', {
        governanceAssignments: [
          storedAssignment(personIds.steward, 'DATA_STEWARD')
        ]
      })
      await linkingDataAsset('DA4DEFG', 'RETIRED')

      const response = await remove(users.steward, 'DA11111')

      expect(bodyOf(response).errors[0].meta).toEqual({
        dataAssetIdentifiers: ['DA2BCDE', 'DA3CDEF'],
        otherDataAssetCount: 1
      })
    })
  })

  describe('when MongoDB can’t say whether a commit was saved', () => {
    // A commit attempt that runs out of time, so MongoDB can't say whether
    // it was saved: `save` says whether it was
    function commitOutcomeUnknown({ save }) {
      const original = ClientSession.prototype.commitTransaction
      vi.spyOn(ClientSession.prototype, 'commitTransaction').mockImplementation(
        async function () {
          await (save ? original.call(this) : this.abortTransaction())
          throw unknownCommitOutcome()
        }
      )
    }

    test('answers 201 for a create it finds was saved, and logs that it looked', async () => {
      commitOutcomeUnknown({ save: true })

      const response = await create(users.steward)

      expect(response.statusCode).toBe(201)
      expect(bodyOf(response).data.id).toBe('DA11111')
      expect(await count(collectionNames.dataAssetChanges)).toBe(1)
      const { _id } = await server.db
        .collection(collectionNames.dataAssets)
        .findOne({ identifier: 'DA11111' })
      expect(
        logLinesIn(
          lines,
          "A data asset write's commit outcome was unknown, so the service looked whether it was saved"
        )
      ).toEqual([
        expect.objectContaining({
          event: { reason: 'ERR_COMMIT_OUTCOME_UNKNOWN', outcome: 'success' },
          record: { id: _id.toHexString() }
        })
      ])
    })

    test('answers 500 for a create it finds wasn’t saved, so the user can try again', async () => {
      commitOutcomeUnknown({ save: false })

      const response = await create(users.steward)

      expect(response.statusCode).toBe(500)
      await expectResponseToMatchOpenApi(response, CREATE)
      expect(await count(collectionNames.dataAssets)).toBe(0)
    })

    test('answers 204 for a delete it finds was saved', async () => {
      const { id } = await created(users.steward)
      commitOutcomeUnknown({ save: true })

      const response = await remove(users.steward, id)

      expect(response.statusCode).toBe(204)
      expect(await count(collectionNames.dataAssets)).toBe(0)
      expect(await count(collectionNames.dataAssetChanges)).toBe(0)
    })

    test('answers 500 for a delete it finds wasn’t saved', async () => {
      const { id } = await created(users.steward)
      commitOutcomeUnknown({ save: false })

      const response = await remove(users.steward, id)

      expect(response.statusCode).toBe(500)
      await expectResponseToMatchOpenApi(response, DELETE)
      expect(await count(collectionNames.dataAssets)).toBe(1)
    })

    test('still refuses a linked draft, which changed nothing, without crediting anyone with a deletion', async () => {
      const { id } = await created(users.steward)
      await insertDataAssets(
        server.db,
        storedDataAsset({
          identifier: 'DA2BCDE',
          organisationId,
          relationships: [
            {
              _id: idFromText('00000000-0000-4000-8000-000000000902'),
              targetResourceIdentifier: id,
              relationshipTypeCode: 'RELATED_TO'
            }
          ]
        })
      )
      commitOutcomeUnknown({ save: true })

      const response = await remove(users.steward, id)

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['DRAFT_IS_LINKED'])
      expect(
        auditEventsIn(lines).filter(
          ({ event }) => event.action === 'data-asset-deleted'
        )
      ).toEqual([])
    })

    test('answers 500 when the write itself fails with that label, as nothing was saved', async () => {
      const original = Collection.prototype.insertOne
      vi.spyOn(Collection.prototype, 'insertOne').mockImplementation(function (
        ...args
      ) {
        if (this.collectionName === collectionNames.dataAssets) {
          throw unknownCommitOutcome()
        }
        return original.apply(this, args)
      })

      const response = await create(users.steward)

      expect(response.statusCode).toBe(500)
      expect(await count(collectionNames.dataAssets)).toBe(0)
    })

    test('saves neither the data asset nor its change history when the history write fails', async () => {
      const original = Collection.prototype.insertOne
      vi.spyOn(Collection.prototype, 'insertOne').mockImplementation(function (
        ...args
      ) {
        if (this.collectionName === collectionNames.dataAssetChanges) {
          throw new Error('Example failure')
        }
        return original.apply(this, args)
      })

      const response = await create(users.steward)

      expect(response.statusCode).toBe(500)
      expect(await count(collectionNames.dataAssets)).toBe(0)
      expect(await count(collectionNames.dataAssetChanges)).toBe(0)
    })
  })
})
