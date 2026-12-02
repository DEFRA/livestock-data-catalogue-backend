import { collectionNames } from '#/database/collection-names.js'
import {
  LIST_ADDRESS,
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
  storedDataAsset,
  users
} from '#test/helpers/data-assets.js'
import {
  assignmentWithId,
  dataOwnerChangeDocument,
  daysFromToday,
  governanceCatalogue,
  identifiers,
  insertGovernanceRecords,
  itemIds,
  link,
  operations
} from '#test/helpers/governance.js'
import { expectResponseToMatchOpenApi } from '#test/helpers/openapi.js'

vi.mock('@defra/hapi-auth-oidc', async () =>
  (await import('#test/helpers/web-identity.js')).hapiAuthOidcStandIn()
)

const CHANGE_OWNER = operations.changeDataOwner
const UNKNOWN_PERSON_ID = '00000000-0000-4000-8000-0000000002ff'
const MAX_ASSIGNMENTS = 200

function bodyOf(response) {
  return JSON.parse(response.payload)
}

function codesOf(response) {
  return bodyOf(response).errors.map(({ code }) => code)
}

function errorsOf(response) {
  return bodyOf(response).errors.map(({ code, source }) => [
    code,
    source?.pointer
  ])
}

describe('#data assets: change the Data Owner (S17, D39)', () => {
  let server
  let send
  let lines
  let seeded

  beforeAll(async () => {
    let stub
    ;({ server, stub } = await startDataAssetServer())
    send = sender(server)
    const { organisationId, personIds } = await seedOrganisationAndPeople(
      server.db,
      stub
    )
    const records = await insertGovernanceRecords(server.db)
    seeded = { organisationId, personIds, records }
  })

  beforeEach(async () => {
    await resetDataAssets(server.db)
    await insertDataAssets(server.db, ...governanceCatalogue(seeded))
    lines = captureStdout()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await stopDataAssetServer(server)
  })

  async function changeOwner(identifier, content = {}, options = {}) {
    const { as = users.administrator, ifMatch = '"1"', payload } = options
    const response = await send({
      ...CHANGE_OWNER,
      url: `${LIST_ADDRESS}/${identifier}/data-owner-changes`,
      as,
      payload:
        payload ??
        dataOwnerChangeDocument({
          personId: seeded.personIds.otherSteward,
          endDate: daysFromToday(30),
          startDate: daysFromToday(31),
          ...content
        }),
      headers: ifMatch === null ? {} : { 'if-match': ifMatch }
    })
    await expectResponseToMatchOpenApi(response, CHANGE_OWNER)
    return response
  }

  function stored(identifier) {
    return server.db
      .collection(collectionNames.dataAssets)
      .findOne({ identifier })
  }

  async function ownersOf(identifier) {
    const { governanceAssignments } = await stored(identifier)
    return governanceAssignments
      .filter(({ governanceRoleCode }) => governanceRoleCode === 'DATA_OWNER')
      .map(({ _id, personId, effectiveFromDate, effectiveToDate }) => ({
        id: _id.toHexString(),
        personId: personId.toHexString(),
        effectiveFromDate,
        effectiveToDate
      }))
  }

  async function historyOf(identifier) {
    const { _id } = await stored(identifier)
    return server.db
      .collection(collectionNames.dataAssetChanges)
      .find({ dataAssetId: _id }, { sort: { systemCreatedDateTime: 1 } })
      .toArray()
  }

  function draftWithOwners(identifier, assignments) {
    return insertDataAssets(
      server.db,
      storedDataAsset({
        identifier,
        organisationId: seeded.organisationId,
        publicationStateCode: 'DRAFT',
        governanceAssignments: assignments
      })
    )
  }

  describe('D39: change the Data Owner in one step', () => {
    test('201 with the new Data Owner’s assignment; the current one ends, the new one starts the day after, and there’s never a time with 2', async () => {
      const response = await changeOwner(identifiers.draft)

      expect(response.statusCode).toBe(201)
      expect(response.headers.etag).toBe('"2"')
      expect(response.headers.location).toBeUndefined()
      expect(bodyOf(response)).toEqual({
        data: {
          type: 'dataAssetGovernanceAssignments',
          id: expect.stringMatching(/^[\da-f-]{36}$/),
          attributes: {
            effectiveFromDate: daysFromToday(31),
            withdrawnFlag: false
          },
          relationships: {
            person: link('people', seeded.personIds.otherSteward),
            governanceRole: link('dataAssetGovernanceRoles', 'DATA_OWNER')
          }
        },
        meta: { returnedToDraft: false }
      })
      expect(await ownersOf(identifiers.draft)).toEqual([
        {
          id: itemIds.owner,
          personId: seeded.personIds.owner,
          effectiveFromDate: day('2026-01-01'),
          effectiveToDate: day(daysFromToday(30))
        },
        {
          id: bodyOf(response).data.id,
          personId: seeded.personIds.otherSteward,
          effectiveFromDate: day(daysFromToday(31)),
          effectiveToDate: undefined
        }
      ])
    })

    test('is one material change: one CHANGED history entry with both assignments, an audit event and one log line', async () => {
      const { data } = bodyOf(await changeOwner(identifiers.draft))

      const history = await historyOf(identifiers.draft)
      expect(history).toHaveLength(1)
      expect(history[0].itemChanges).toEqual([
        expect.objectContaining({
          memberName: 'governanceAssignments',
          changeKindCode: 'CHANGED',
          governanceRoleCode: 'DATA_OWNER',
          effectiveToDate: day(daysFromToday(30)),
          attributeChanges: [
            {
              attributeName: 'effectiveToDate',
              previousValue: null,
              newValue: day(daysFromToday(30))
            }
          ]
        }),
        expect.objectContaining({
          memberName: 'governanceAssignments',
          changeKindCode: 'ADDED',
          governanceRoleCode: 'DATA_OWNER',
          effectiveFromDate: day(daysFromToday(31))
        })
      ])
      expect(history[0].itemChanges[1].personId.toHexString()).toBe(
        seeded.personIds.otherSteward
      )
      expect(auditEventsIn(lines)).toEqual([
        expect.objectContaining({
          event: expect.objectContaining({ action: 'data-owner-changed' }),
          dataAsset: { id: identifiers.draft },
          governanceAssignment: { id: data.id },
          endedGovernanceAssignment: { id: itemIds.owner },
          change: { memberNames: ['governanceAssignments'] }
        })
      ])
      expect(logLinesIn(lines, 'Data owner changed')).toEqual([
        expect.objectContaining({
          governanceAssignment: { id: data.id },
          endedGovernanceAssignment: { id: itemIds.owner }
        })
      ])
    })

    test('the new Data Owner can start any day after the current one stops on a draft', async () => {
      const response = await changeOwner(identifiers.draft, {
        startDate: daysFromToday(45)
      })

      expect(response.statusCode).toBe(201)
    })

    test('Q41: on a published data asset it sends it back to Draft', async () => {
      const response = await changeOwner(identifiers.published)

      expect(bodyOf(response).meta).toEqual({ returnedToDraft: true })
      expect((await stored(identifiers.published)).publicationStateCode).toBe(
        'DRAFT'
      )
    })

    test('Q42: on a deprecated data asset, a new Data Owner who starts the day after is saved, and it stays deprecated', async () => {
      const response = await changeOwner(identifiers.deprecated)

      expect(response.statusCode).toBe(201)
      expect(bodyOf(response).meta).toEqual({ returnedToDraft: false })
      expect((await stored(identifiers.deprecated)).publicationStateCode).toBe(
        'DEPRECATED'
      )
    })

    test('Q42: on a deprecated data asset, a gap between Data Owners gets 409 DEPRECATED_DATA_OWNER_GAP, and nothing is saved', async () => {
      const response = await changeOwner(identifiers.deprecated, {
        startDate: daysFromToday(32)
      })

      expect(response.statusCode).toBe(409)
      expect(bodyOf(response).errors[0]).toMatchObject({
        code: 'DEPRECATED_DATA_OWNER_GAP',
        detail:
          'The new data owner must start the day after the current data owner stops, because catalogue users can still see this data asset'
      })
      expect((await stored(identifiers.deprecated)).systemRevisionNumber).toBe(
        1
      )
    })
  })

  describe('D39: a change of Data Owner that can’t be made', () => {
    test('with no current Data Owner: 409 NO_CURRENT_DATA_OWNER', async () => {
      const response = await changeOwner(identifiers.noOwnerDraft)

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['NO_CURRENT_DATA_OWNER'])
    })

    test.each([
      ['has an end date already', { to: '2099-12-31' }],
      ['was withdrawn (BQ13)', { withdrawn: true }],
      ['starts later', { from: '2099-01-01' }]
    ])(
      'when the only Data Owner %s: 409 NO_CURRENT_DATA_OWNER',
      async (_scenario, period) => {
        await draftWithOwners('DA89111', [
          assignmentWithId(
            itemIds.owner,
            seeded.personIds.owner,
            'DATA_OWNER',
            period
          )
        ])

        const response = await changeOwner('DA89111')

        expect(response.statusCode).toBe(409)
        expect(codesOf(response)).toEqual(['NO_CURRENT_DATA_OWNER'])
      }
    )

    test('an unregistered new Data Owner: 404 CHOOSE_REGISTERED_PERSON', async () => {
      const response = await changeOwner(identifiers.draft, {
        personId: UNKNOWN_PERSON_ID
      })

      expect(response.statusCode).toBe(404)
      expect(errorsOf(response)).toEqual([
        ['CHOOSE_REGISTERED_PERSON', '/data/relationships/newDataOwner']
      ])
    })

    test('an end date before the current Data Owner started, and a start not after it: 422 DATE_ORDER for each, at once', async () => {
      const response = await changeOwner(identifiers.draft, {
        endDate: '2025-12-31',
        startDate: '2025-12-31'
      })

      expect(response.statusCode).toBe(422)
      expect(errorsOf(response)).toEqual([
        ['DATE_ORDER', '/data/attributes/currentDataOwnerEffectiveToDate'],
        ['DATE_ORDER', '/data/attributes/newDataOwnerEffectiveFromDate']
      ])
    })

    test('a new Data Owner who starts on the day the current one stops: 422 DATE_ORDER', async () => {
      const response = await changeOwner(identifiers.draft, {
        startDate: daysFromToday(30)
      })

      expect(response.statusCode).toBe(422)
      expect(errorsOf(response)).toEqual([
        ['DATE_ORDER', '/data/attributes/newDataOwnerEffectiveFromDate']
      ])
    })

    test('a new Data Owner whose period would overlap a Data Owner already planned: 409 DATA_OWNER_OVERLAP', async () => {
      await draftWithOwners('DA89112', [
        assignmentWithId(itemIds.owner, seeded.personIds.owner, 'DATA_OWNER'),
        // Stored before the rules: the current owner has no end date
        assignmentWithId(
          itemIds.secondSteward,
          seeded.personIds.creator,
          'DATA_OWNER',
          { from: '2099-01-01' }
        )
      ])

      const response = await changeOwner('DA89112')

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['DATA_OWNER_OVERLAP'])
    })

    test('a new Data Owner who was the Data Owner from the same date in a withdrawn assignment: 409 ASSIGNMENT_OVERLAP', async () => {
      await draftWithOwners('DA89114', [
        assignmentWithId(itemIds.owner, seeded.personIds.owner, 'DATA_OWNER'),
        assignmentWithId(
          itemIds.secondSteward,
          seeded.personIds.otherSteward,
          'DATA_OWNER',
          { from: daysFromToday(31), withdrawn: true }
        )
      ])

      const response = await changeOwner('DA89114')

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['ASSIGNMENT_OVERLAP'])
    })

    test('A8: a data asset with 200 assignments: 409 LIST_FULL', async () => {
      await draftWithOwners('DA89113', [
        assignmentWithId(itemIds.owner, seeded.personIds.owner, 'DATA_OWNER'),
        ...Array.from({ length: MAX_ASSIGNMENTS - 1 }, (_, index) =>
          assignmentWithId(
            `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
            seeded.personIds.creator,
            'DATA_STEWARD',
            { withdrawn: true }
          )
        )
      ])

      const response = await changeOwner('DA89113')

      expect(response.statusCode).toBe(409)
      expect(bodyOf(response).errors[0]).toMatchObject({
        code: 'LIST_FULL',
        detail: 'A data asset can have up to 200 assignments'
      })
    })

    test('a body whose type isn’t dataOwnerChanges gets 409 ID_MISMATCH, and one with an id 403 READ_ONLY', async () => {
      const document = dataOwnerChangeDocument({
        personId: seeded.personIds.otherSteward,
        endDate: daysFromToday(30),
        startDate: daysFromToday(31)
      })
      const otherType = await changeOwner(identifiers.draft, undefined, {
        payload: {
          data: { ...document.data, type: 'dataAssetGovernanceAssignments' }
        }
      })
      const withId = await changeOwner(identifiers.draft, undefined, {
        payload: { data: { ...document.data, id: itemIds.unknown } }
      })

      expect(codesOf(otherType)).toEqual(['ID_MISMATCH'])
      expect(withId.statusCode).toBe(403)
      expect(codesOf(withId)).toEqual(['READ_ONLY'])
    })

    test('a new Data Owner linkage id over 200 characters gets 400 TOO_LONG', async () => {
      const response = await changeOwner(identifiers.draft, {
        personId: 'a'.repeat(201)
      })

      expect(response.statusCode).toBe(400)
      expect(errorsOf(response)).toEqual([
        ['TOO_LONG', '/data/relationships/newDataOwner/data/id']
      ])
    })

    test('a missing date gets 400 REQUIRED', async () => {
      const document = dataOwnerChangeDocument({
        personId: seeded.personIds.otherSteward,
        endDate: daysFromToday(30),
        startDate: daysFromToday(31)
      })
      delete document.data.attributes.newDataOwnerEffectiveFromDate

      const response = await changeOwner(identifiers.draft, undefined, {
        payload: document
      })

      expect(response.statusCode).toBe(400)
      expect(errorsOf(response)).toEqual([
        ['REQUIRED', '/data/attributes/newDataOwnerEffectiveFromDate']
      ])
    })
  })

  describe('Only a catalogue administrator changes the Data Owner (Q24)', () => {
    test.each([
      ['no token', identifiers.published, null, 401],
      ['a catalogue user', identifiers.published, users.catalogueUser, 403],
      [
        'only the DataOwner role',
        identifiers.published,
        users.dataOwnerOnly,
        403
      ],
      ['its current Data Steward', identifiers.draft, users.steward, 403],
      [
        'a data steward who can’t see the draft',
        identifiers.draft,
        users.otherSteward,
        404
      ]
    ])(
      '%s gets %i, and nothing is saved',
      async (_who, identifier, as, status) => {
        const response = await changeOwner(identifier, {}, { as })

        expect(response.statusCode).toBe(status)
        expect((await stored(identifier)).systemRevisionNumber).toBe(1)
      }
    )

    test('a data steward is told to ask a catalogue administrator', async () => {
      const response = await changeOwner(
        identifiers.draft,
        {},
        { as: users.steward }
      )

      expect(codesOf(response)).toEqual(['ASK_CATALOGUE_ADMINISTRATOR'])
    })

    test('without If-Match it gets 428, and with an old one 412', async () => {
      const missing = await changeOwner(
        identifiers.draft,
        {},
        { ifMatch: null }
      )
      const old = await changeOwner(identifiers.draft, {}, { ifMatch: '"2"' })

      expect(missing.statusCode).toBe(428)
      expect(old.statusCode).toBe(412)
      expect((await stored(identifiers.draft)).systemRevisionNumber).toBe(1)
    })

    test('a retired data asset can’t change: 409 RETIRED_IS_READ_ONLY', async () => {
      const response = await changeOwner(identifiers.retired)

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['RETIRED_IS_READ_ONLY'])
    })
  })
})
