import { collectionNames } from '#/database/collection-names.js'
import { todayInLondon } from '#/repositories/business-dates.js'
import { newId } from '#/repositories/ids.js'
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
  storedDataAsset,
  users
} from '#test/helpers/data-assets.js'
import {
  assignmentWithId,
  daysFromToday,
  governanceCatalogue,
  identifiers,
  insertGovernanceRecords,
  itemIds,
  link,
  newAssignmentDocument,
  operations,
  periodChangeDocument
} from '#test/helpers/governance.js'
import { expectResponseToMatchOpenApi } from '#test/helpers/openapi.js'

vi.mock('@defra/hapi-auth-oidc', async () =>
  (await import('#test/helpers/web-identity.js')).hapiAuthOidcStandIn()
)

const ADD = operations.addAssignment
const CHANGE = operations.changeAssignment
const ASSIGNMENTS_TYPE = 'dataAssetGovernanceAssignments'
const MANAGED = 'filter%5Bmanaged%5D=true'
const UNKNOWN_PERSON_ID = '00000000-0000-4000-8000-0000000002ff'
const MAX_ASSIGNMENTS = 200

// A signed-in user with no catalogue role at all
const NO_ROLE_USER = Object.freeze({
  oid: '00000000-0000-4000-8000-0000000000af',
  roles: []
})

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

describe('#data assets: governance assignments (S17, BQ13, BQ26)', () => {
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

  function headersFor(ifMatch) {
    return ifMatch === null ? {} : { 'if-match': ifMatch }
  }

  function add(identifier, payload, options = {}) {
    const { as = users.administrator, ifMatch = '"1"' } = options
    return send({
      ...ADD,
      url: `${LIST_ADDRESS}/${identifier}/governance-assignments`,
      as,
      payload,
      headers: headersFor(ifMatch)
    })
  }

  function change(identifier, id, content, options = {}) {
    const { as = users.administrator, ifMatch = '"1"', payload } = options
    return send({
      ...CHANGE,
      url: `${LIST_ADDRESS}/${identifier}/governance-assignments/${id}`,
      as,
      payload: payload ?? periodChangeDocument(ASSIGNMENTS_TYPE, id, content),
      headers: headersFor(ifMatch)
    })
  }

  async function checked(responsePromise, operation) {
    const response = await responsePromise
    await expectResponseToMatchOpenApi(response, operation)
    return response
  }

  async function read(identifier, as) {
    const response = await send({
      method: 'GET',
      url: `${LIST_ADDRESS}/${identifier}?include=governanceAssignments`,
      as
    })
    await expectResponseToMatchOpenApi(response, READ)
    return response
  }

  function stored(identifier) {
    return server.db
      .collection(collectionNames.dataAssets)
      .findOne({ identifier })
  }

  async function storedAssignments(identifier) {
    const { governanceAssignments } = await stored(identifier)
    return governanceAssignments
  }

  async function storedAssignment(identifier, id) {
    return (await storedAssignments(identifier)).find(
      ({ _id }) => _id.toHexString() === id
    )
  }

  async function historyOf(identifier) {
    const { _id } = await stored(identifier)
    return server.db
      .collection(collectionNames.dataAssetChanges)
      .find({ dataAssetId: _id }, { sort: { systemCreatedDateTime: 1 } })
      .toArray()
  }

  function steward(personKey, attributes) {
    return newAssignmentDocument({
      personId: seeded.personIds[personKey],
      ...(attributes && { attributes })
    })
  }

  function owner(personKey, attributes) {
    return newAssignmentDocument({
      personId: seeded.personIds[personKey],
      roleCode: 'DATA_OWNER',
      ...(attributes && { attributes })
    })
  }

  describe('S17: Assign a Person to a governance role', () => {
    test('a Data Steward: 201 with the assignment, meta.returnedToDraft, the data asset’s new ETag and no Location header', async () => {
      const response = await checked(
        add(
          identifiers.draft,
          steward('otherSteward', {
            effectiveFromDate: daysFromToday(0),
            effectiveToDate: daysFromToday(90)
          })
        ),
        ADD
      )

      expect(response.statusCode).toBe(201)
      expect(response.headers.etag).toBe('"2"')
      expect(response.headers.location).toBeUndefined()
      expect(bodyOf(response)).toEqual({
        data: {
          type: ASSIGNMENTS_TYPE,
          id: expect.stringMatching(/^[\da-f-]{36}$/),
          attributes: {
            effectiveFromDate: daysFromToday(0),
            effectiveToDate: daysFromToday(90),
            withdrawnFlag: false
          },
          relationships: {
            person: link('people', seeded.personIds.otherSteward),
            governanceRole: link('dataAssetGovernanceRoles', 'DATA_STEWARD')
          }
        },
        meta: { returnedToDraft: false }
      })
      const saved = await stored(identifiers.draft)
      expect(saved.metadataDate).toEqual(todayInLondon(new Date()))
      expect(saved.governanceAssignments.at(-1)).toEqual({
        _id: expect.anything(),
        personId: expect.anything(),
        governanceRoleCode: 'DATA_STEWARD',
        effectiveFromDate: todayInLondon(new Date()),
        effectiveToDate: expect.any(Date)
      })
      expect(saved.governanceAssignments.at(-1).personId.toHexString()).toBe(
        seeded.personIds.otherSteward
      )
    })

    test('a Data Owner, on a data asset with none', async () => {
      const response = await checked(
        add(identifiers.noOwnerDraft, owner('owner')),
        ADD
      )

      expect(response.statusCode).toBe(201)
      expect(bodyOf(response).data.relationships.governanceRole).toEqual(
        link('dataAssetGovernanceRoles', 'DATA_OWNER')
      )
    })

    test('a Data Owner, on a data asset with no assignments at all', async () => {
      const document = storedDataAsset({
        identifier: 'DA88887',
        organisationId: seeded.organisationId,
        publicationStateCode: 'DRAFT'
      })
      delete document.governanceAssignments
      await insertDataAssets(server.db, document)

      const response = await checked(add('DA88887', owner('owner')), ADD)

      expect(response.statusCode).toBe(201)
      expect(await storedAssignments('DA88887')).toHaveLength(1)
    })

    test('Several Data Stewards may be current together, and the new one manages the data asset', async () => {
      await checked(add(identifiers.draft, steward('otherSteward')), ADD)

      const asSteward = await read(identifiers.draft, users.steward)
      const asOther = await read(identifiers.draft, users.otherSteward)

      expect(asSteward.statusCode).toBe(200)
      expect(asOther.statusCode).toBe(200)
      expect(bodyOf(asOther).data.meta.permissions.canManage).toBe(true)
    })

    test('is a material change: one CHANGED history entry with the assignment, by IDs, an audit event and one log line, never the person’s name', async () => {
      const { data } = bodyOf(
        await add(identifiers.draft, steward('otherSteward'))
      )

      const [entry] = await historyOf(identifiers.draft)
      expect(entry).toMatchObject({
        changeTypeCode: 'CHANGED',
        madeByRoleCode: 'CATALOGUE_ADMINISTRATOR',
        systemCreatedByUserId: users.administrator.oid,
        attributeChanges: [],
        itemChanges: [
          {
            memberName: 'governanceAssignments',
            changeKindCode: 'ADDED',
            governanceRoleCode: 'DATA_STEWARD',
            effectiveFromDate: todayInLondon(new Date())
          }
        ]
      })
      expect(entry.itemChanges[0].itemId.toHexString()).toBe(data.id)
      expect(entry.itemChanges[0].personId.toHexString()).toBe(
        seeded.personIds.otherSteward
      )
      expect(auditEventsIn(lines)).toEqual([
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'governance-assignment-added'
          }),
          user: {
            id: users.administrator.oid,
            roles: ['CATALOGUE_ADMINISTRATOR']
          },
          dataAsset: { id: identifiers.draft },
          governanceAssignment: { id: data.id },
          change: { memberNames: ['governanceAssignments'] }
        })
      ])
      expect(logLinesIn(lines, 'Governance assignment added')).toEqual([
        expect.objectContaining({
          dataAsset: { id: identifiers.draft },
          governanceAssignment: { id: data.id }
        })
      ])
      expect(lines.join('\n')).not.toContain('Example Other Steward')
    })

    test('Q41: adding one to a published data asset sends it back to Draft', async () => {
      const response = await checked(
        add(identifiers.published, steward('otherSteward')),
        ADD
      )

      expect(bodyOf(response).meta).toEqual({ returnedToDraft: true })
      expect((await stored(identifiers.published)).publicationStateCode).toBe(
        'DRAFT'
      )
      expect(
        (await historyOf(identifiers.published)).map(
          ({ changeTypeCode }) => changeTypeCode
        )
      ).toEqual(['CHANGED', 'RETURNED_TO_DRAFT'])
    })

    test('Q42: adding one to a deprecated data asset keeps it deprecated', async () => {
      const response = await checked(
        add(identifiers.deprecated, steward('otherSteward')),
        ADD
      )

      expect(response.statusCode).toBe(201)
      expect(bodyOf(response).meta).toEqual({ returnedToDraft: false })
      expect((await stored(identifiers.deprecated)).publicationStateCode).toBe(
        'DEPRECATED'
      )
    })
  })

  describe('S17: who can be assigned, and when', () => {
    test.each([
      [
        'an organisation',
        link('organisations', '00000000-0000-4000-8000-000000000001')
      ],
      ['a data asset', link('dataAssets', identifiers.published)]
    ])(
      'Data Owner and Data Steward must be People: %s gets 422 ROLE_MUST_BE_PERSON',
      async (_scenario, person) => {
        const response = await checked(
          add(identifiers.draft, newAssignmentDocument({ person })),
          ADD
        )

        expect(response.statusCode).toBe(422)
        expect(errorsOf(response)).toEqual([
          ['ROLE_MUST_BE_PERSON', '/data/relationships/person']
        ])
        expect(await storedAssignments(identifiers.draft)).toHaveLength(2)
      }
    )

    test.each([
      ['an unregistered person', UNKNOWN_PERSON_ID],
      ['an ID that isn’t a UUID, such as "APHA"', 'APHA']
    ])(
      'Reject %s: 404 CHOOSE_REGISTERED_PERSON',
      async (_scenario, personId) => {
        const response = await checked(
          add(identifiers.draft, newAssignmentDocument({ personId })),
          ADD
        )

        expect(response.statusCode).toBe(404)
        expect(errorsOf(response)).toEqual([
          ['CHOOSE_REGISTERED_PERSON', '/data/relationships/person']
        ])
      }
    )

    test('an unknown person and an unknown governance role get 404, at once', async () => {
      const response = await checked(
        add(
          identifiers.draft,
          newAssignmentDocument({
            personId: UNKNOWN_PERSON_ID,
            roleCode: 'DATA_CUSTODIAN'
          })
        ),
        ADD
      )

      expect(response.statusCode).toBe(404)
      expect(errorsOf(response)).toEqual([
        ['CHOOSE_REGISTERED_PERSON', '/data/relationships/person'],
        ['UNKNOWN_CODE', '/data/relationships/governanceRole']
      ])
    })

    test('Reject an effective to date before the effective from date: 422 DATE_ORDER', async () => {
      const response = await checked(
        add(
          identifiers.draft,
          steward('otherSteward', {
            effectiveFromDate: daysFromToday(10),
            effectiveToDate: daysFromToday(9)
          })
        ),
        ADD
      )

      expect(response.statusCode).toBe(422)
      expect(errorsOf(response)).toEqual([
        ['DATE_ORDER', '/data/attributes/effectiveToDate']
      ])
      expect(bodyOf(response).errors[0].detail).toBe(
        'The effective to date cannot be before the effective from date'
      )
    })

    test('Only one current Data Owner at a time: a second Data Owner for the same days gets 409 DATA_OWNER_OVERLAP, nothing created', async () => {
      const response = await checked(
        add(identifiers.draft, owner('otherSteward')),
        ADD
      )

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['DATA_OWNER_OVERLAP'])
      expect(await storedAssignments(identifiers.draft)).toHaveLength(2)
    })

    test('the same person can’t hold the same role in overlapping periods: 409 ASSIGNMENT_OVERLAP', async () => {
      const response = await checked(
        add(identifiers.draft, steward('steward')),
        ADD
      )

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['ASSIGNMENT_OVERLAP'])
    })

    test('the same person, role and start date as a withdrawn assignment, its key, gets 409 ASSIGNMENT_OVERLAP in its own words', async () => {
      await checked(
        change(identifiers.draft, itemIds.owner, {
          attributes: { withdrawnFlag: true }
        }),
        CHANGE
      )

      const response = await checked(
        add(
          identifiers.draft,
          owner('owner', { effectiveFromDate: '2026-01-01' }),
          { ifMatch: '"2"' }
        ),
        ADD
      )

      expect(response.statusCode).toBe(409)
      expect(bodyOf(response).errors[0]).toMatchObject({
        code: 'ASSIGNMENT_OVERLAP',
        detail:
          'This person already had this role from this date, in an assignment that was withdrawn. Choose another date'
      })
    })

    test('A8: a data asset with 200 assignments gets 409 LIST_FULL', async () => {
      await insertDataAssets(
        server.db,
        storedDataAsset({
          identifier: 'DA88888',
          organisationId: seeded.organisationId,
          publicationStateCode: 'DRAFT',
          governanceAssignments: Array.from(
            { length: MAX_ASSIGNMENTS },
            (_, index) =>
              assignmentWithId(
                `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
                seeded.personIds.creator,
                'DATA_STEWARD',
                { withdrawn: true, from: '2026-01-01' }
              )
          )
        })
      )
      // Every one is the same key, which only stored data could hold, so
      // the new one is someone else
      const response = await checked(
        add('DA88888', steward('otherSteward')),
        ADD
      )

      expect(response.statusCode).toBe(409)
      expect(bodyOf(response).errors[0]).toMatchObject({
        code: 'LIST_FULL',
        detail: 'A data asset can have up to 200 assignments'
      })
    })

    test.each([
      [
        'no effective from date',
        { effectiveToDate: daysFromToday(1) },
        ['REQUIRED', '/data/attributes/effectiveFromDate']
      ],
      [
        'a date and time',
        { effectiveFromDate: '2027-01-01T00:00:00Z' },
        ['NOT_A_DATE', '/data/attributes/effectiveFromDate']
      ],
      [
        'a date that isn’t real',
        { effectiveFromDate: '2027-02-30' },
        ['NOT_A_REAL_DATE', '/data/attributes/effectiveFromDate']
      ],
      [
        'a withdrawal',
        { effectiveFromDate: daysFromToday(0), withdrawnFlag: true },
        ['UNKNOWN_MEMBER', '/data/attributes/withdrawnFlag']
      ]
    ])('%s gets 400', async (_scenario, attributes, error) => {
      const response = await checked(
        add(identifiers.draft, steward('otherSteward', attributes)),
        ADD
      )

      expect(response.statusCode).toBe(400)
      expect(errorsOf(response)).toEqual([error])
    })

    test('an id gets 403 READ_ONLY, and a type that isn’t the address’s 409 ID_MISMATCH', async () => {
      const withId = await checked(
        add(identifiers.draft, {
          data: { ...steward('otherSteward').data, id: itemIds.unknown }
        }),
        ADD
      )
      const otherType = await checked(
        add(identifiers.draft, {
          data: { ...steward('otherSteward').data, type: 'dataAssetCustodians' }
        }),
        ADD
      )

      expect(withId.statusCode).toBe(403)
      expect(errorsOf(withId)).toEqual([['READ_ONLY', '/data/id']])
      expect(otherType.statusCode).toBe(409)
      expect(codesOf(otherType)).toEqual(['ID_MISMATCH'])
    })
  })

  describe('S17: End an assignment, or change its end date', () => {
    test('200 with the ended assignment; the history records its new end date', async () => {
      const response = await checked(
        change(identifiers.draft, itemIds.steward, {
          attributes: { effectiveToDate: daysFromToday(30) }
        }),
        CHANGE
      )

      expect(response.statusCode).toBe(200)
      expect(response.headers.etag).toBe('"2"')
      expect(bodyOf(response)).toEqual({
        data: {
          type: ASSIGNMENTS_TYPE,
          id: itemIds.steward,
          attributes: {
            effectiveFromDate: '2026-01-01',
            effectiveToDate: daysFromToday(30),
            withdrawnFlag: false
          },
          relationships: {
            person: link('people', seeded.personIds.steward),
            governanceRole: link('dataAssetGovernanceRoles', 'DATA_STEWARD')
          }
        },
        meta: { returnedToDraft: false }
      })
      const [entry] = await historyOf(identifiers.draft)
      expect(entry.itemChanges).toEqual([
        expect.objectContaining({
          memberName: 'governanceAssignments',
          changeKindCode: 'CHANGED',
          attributeChanges: [
            {
              attributeName: 'effectiveToDate',
              previousValue: null,
              newValue: expect.any(Date)
            }
          ]
        })
      ])
      expect(auditEventsIn(lines)).toEqual([
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'governance-assignment-changed'
          }),
          governanceAssignment: { id: itemIds.steward },
          change: { memberNames: ['governanceAssignments'] }
        })
      ])
      expect(logLinesIn(lines, 'Governance assignment changed')).toHaveLength(1)
    })

    test('ended today, they are still the Data Steward today', async () => {
      await checked(
        change(identifiers.draft, itemIds.steward, {
          attributes: { effectiveToDate: daysFromToday(0) }
        }),
        CHANGE
      )

      expect((await read(identifiers.draft, users.steward)).statusCode).toBe(
        200
      )
    })

    test('ended yesterday, they are no longer the Data Steward today, so can’t see the draft', async () => {
      await checked(
        change(identifiers.draft, itemIds.steward, {
          attributes: { effectiveToDate: daysFromToday(-1) }
        }),
        CHANGE
      )

      expect((await read(identifiers.draft, users.steward)).statusCode).toBe(
        404
      )
    })

    test('an end date can be changed', async () => {
      await insertDataAssets(
        server.db,
        storedDataAsset({
          identifier: 'DA88889',
          organisationId: seeded.organisationId,
          publicationStateCode: 'DRAFT',
          governanceAssignments: [
            assignmentWithId(
              itemIds.steward,
              seeded.personIds.steward,
              'DATA_STEWARD',
              { to: '2027-03-31' }
            )
          ]
        })
      )

      const response = await checked(
        change('DA88889', itemIds.steward, {
          attributes: { effectiveToDate: '2027-06-30' }
        }),
        CHANGE
      )

      expect(response.statusCode).toBe(200)
      expect(bodyOf(response).data.attributes.effectiveToDate).toBe(
        '2027-06-30'
      )
    })

    test('D40: the end date it already has changes nothing: 200, the same ETag, no history and no audit', async () => {
      await checked(
        change(identifiers.draft, itemIds.steward, {
          attributes: { effectiveToDate: daysFromToday(30) }
        }),
        CHANGE
      )
      lines.length = 0

      const response = await checked(
        change(
          identifiers.draft,
          itemIds.steward,
          { attributes: { effectiveToDate: daysFromToday(30) } },
          { ifMatch: '"2"' }
        ),
        CHANGE
      )

      expect(response.statusCode).toBe(200)
      expect(response.headers.etag).toBe('"2"')
      expect(await historyOf(identifiers.draft)).toHaveLength(1)
      expect(auditEventsIn(lines)).toEqual([])
    })

    test('Reject an effective to date before the effective from date: 422 DATE_ORDER, nothing saved', async () => {
      const response = await checked(
        change(identifiers.draft, itemIds.steward, {
          attributes: { effectiveToDate: '2025-12-31' }
        }),
        CHANGE
      )

      expect(response.statusCode).toBe(422)
      expect(errorsOf(response)).toEqual([
        ['DATE_ORDER', '/data/attributes/effectiveToDate']
      ])
      expect((await stored(identifiers.draft)).systemRevisionNumber).toBe(1)
    })

    test('an end date moved so 2 Data Owners would overlap gets 409 DATA_OWNER_OVERLAP', async () => {
      await insertDataAssets(
        server.db,
        storedDataAsset({
          identifier: 'DA88891',
          organisationId: seeded.organisationId,
          publicationStateCode: 'DRAFT',
          governanceAssignments: [
            assignmentWithId(
              itemIds.owner,
              seeded.personIds.owner,
              'DATA_OWNER',
              {
                to: '2027-03-31'
              }
            ),
            assignmentWithId(
              itemIds.secondSteward,
              seeded.personIds.otherSteward,
              'DATA_OWNER',
              { from: '2027-04-01' }
            )
          ]
        })
      )

      const response = await checked(
        change('DA88891', itemIds.owner, {
          attributes: { effectiveToDate: '2027-04-01' }
        }),
        CHANGE
      )

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['DATA_OWNER_OVERLAP'])
      expect(
        (await storedAssignment('DA88891', itemIds.owner)).effectiveToDate
      ).toEqual(new Date('2027-03-31T00:00:00.000Z'))
    })

    test('an end date moved so the same person’s periods in a role overlap gets 409 ASSIGNMENT_OVERLAP', async () => {
      await insertDataAssets(
        server.db,
        storedDataAsset({
          identifier: 'DA88892',
          organisationId: seeded.organisationId,
          publicationStateCode: 'DRAFT',
          governanceAssignments: [
            assignmentWithId(
              itemIds.steward,
              seeded.personIds.steward,
              'DATA_STEWARD',
              { to: '2027-03-31' }
            ),
            assignmentWithId(
              itemIds.secondSteward,
              seeded.personIds.steward,
              'DATA_STEWARD',
              { from: '2027-06-01' }
            )
          ]
        })
      )

      const response = await checked(
        change('DA88892', itemIds.steward, {
          attributes: { effectiveToDate: '2027-06-01' }
        }),
        CHANGE
      )

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['ASSIGNMENT_OVERLAP'])
    })

    test('an end date can’t be removed, and the person, role and start date never change: 403 READ_ONLY for each, at once', async () => {
      const response = await checked(
        change(identifiers.draft, itemIds.steward, {
          attributes: {
            effectiveToDate: null,
            effectiveFromDate: '2026-02-01',
            withdrawnFlag: false
          },
          relationships: {
            person: link('people', seeded.personIds.otherSteward),
            governanceRole: link('dataAssetGovernanceRoles', 'DATA_OWNER')
          }
        }),
        CHANGE
      )

      expect(response.statusCode).toBe(403)
      expect(errorsOf(response)).toEqual([
        ['READ_ONLY', '/data/attributes/effectiveFromDate'],
        ['READ_ONLY', '/data/attributes/effectiveToDate'],
        ['READ_ONLY', '/data/attributes/withdrawnFlag'],
        ['READ_ONLY', '/data/relationships/person'],
        ['READ_ONLY', '/data/relationships/governanceRole']
      ])
      expect((await stored(identifiers.draft)).systemRevisionNumber).toBe(1)
    })

    test.each([
      [
        'no attributes',
        { data: { type: ASSIGNMENTS_TYPE, id: itemIds.steward } }
      ],
      [
        'empty attributes',
        {
          data: { type: ASSIGNMENTS_TYPE, id: itemIds.steward, attributes: {} }
        }
      ],
      [
        'an unknown member',
        {
          data: {
            type: ASSIGNMENTS_TYPE,
            id: itemIds.steward,
            attributes: { effectiveToDate: daysFromToday(1), note: 'Example' }
          }
        }
      ]
    ])('%s gets 400', async (_scenario, payload) => {
      const response = await checked(
        change(identifiers.draft, itemIds.steward, undefined, { payload }),
        CHANGE
      )

      expect(response.statusCode).toBe(400)
    })

    test.each([
      ['a type over 50 characters', { type: 'a'.repeat(51) }],
      ['an id over 200 characters', { id: 'a'.repeat(201) }]
    ])('%s gets 400 TOO_LONG', async (_scenario, data) => {
      const response = await checked(
        change(identifiers.draft, itemIds.steward, undefined, {
          payload: periodChangeDocument(ASSIGNMENTS_TYPE, itemIds.steward, {
            attributes: { effectiveToDate: daysFromToday(1) },
            data
          })
        }),
        CHANGE
      )

      expect(response.statusCode).toBe(400)
      expect(codesOf(response)).toEqual(['TOO_LONG'])
    })

    test('a person linkage id over 200 characters gets 400 TOO_LONG', async () => {
      const response = await checked(
        add(
          identifiers.draft,
          newAssignmentDocument({ personId: 'a'.repeat(201) })
        ),
        ADD
      )

      expect(response.statusCode).toBe(400)
      expect(codesOf(response)).toEqual(['TOO_LONG'])
    })

    test('a body whose type or id isn’t the address’s gets 409 ID_MISMATCH', async () => {
      const otherType = await checked(
        change(identifiers.draft, itemIds.steward, undefined, {
          payload: periodChangeDocument(
            'dataAssetCustodians',
            itemIds.steward,
            {
              attributes: { effectiveToDate: daysFromToday(1) }
            }
          )
        }),
        CHANGE
      )
      const otherId = await checked(
        change(identifiers.draft, itemIds.steward, undefined, {
          payload: periodChangeDocument(ASSIGNMENTS_TYPE, itemIds.owner, {
            attributes: { effectiveToDate: daysFromToday(1) }
          })
        }),
        CHANGE
      )

      expect(codesOf(otherType)).toEqual(['ID_MISMATCH'])
      expect(codesOf(otherId)).toEqual(['ID_MISMATCH'])
    })

    test.each([
      ['an unknown assignment', itemIds.unknown],
      ['another data asset’s assignment', itemIds.otherSteward],
      ['an ID that isn’t a UUID', 'not-an-id']
    ])('%s gets 404', async (_scenario, id) => {
      const response = await checked(
        change(identifiers.draft, id, {
          attributes: { effectiveToDate: daysFromToday(1) }
        }),
        CHANGE
      )

      expect(response.statusCode).toBe(404)
      expect(codesOf(response)).toEqual(['NOT_FOUND'])
    })

    test('Q41: ending one on a published data asset sends it back to Draft', async () => {
      const response = await checked(
        change(identifiers.published, itemIds.publishedSteward, {
          attributes: { effectiveToDate: daysFromToday(30) }
        }),
        CHANGE
      )

      expect(bodyOf(response).meta).toEqual({ returnedToDraft: true })
    })
  })

  describe('BQ13: withdraw a mistaken assignment', () => {
    test('200 with withdrawnFlag true; it’s kept, and the history records a WITHDRAWN item', async () => {
      const response = await checked(
        change(identifiers.draft, itemIds.owner, {
          attributes: { withdrawnFlag: true }
        }),
        CHANGE
      )

      expect(response.statusCode).toBe(200)
      expect(bodyOf(response).data.attributes).toEqual({
        effectiveFromDate: '2026-01-01',
        withdrawnFlag: true
      })
      expect(await storedAssignments(identifiers.draft)).toHaveLength(2)
      expect(
        (await storedAssignment(identifiers.draft, itemIds.owner)).withdrawnFlag
      ).toBe(true)
      const [entry] = await historyOf(identifiers.draft)
      expect(entry.itemChanges).toEqual([
        expect.objectContaining({
          changeKindCode: 'WITHDRAWN',
          governanceRoleCode: 'DATA_OWNER'
        })
      ])
    })

    test('A withdrawn assignment is never current: the Data Steward no longer manages the draft, or lists it among theirs', async () => {
      await checked(
        change(identifiers.draft, itemIds.steward, {
          attributes: { withdrawnFlag: true }
        }),
        CHANGE
      )

      const response = await send({
        method: 'GET',
        url: `${LIST_ADDRESS}?${MANAGED}`,
        as: users.steward
      })
      expect(bodyOf(response).data.map(({ id }) => id)).not.toContain(
        identifiers.draft
      )
      expect((await read(identifiers.draft, users.steward)).statusCode).toBe(
        404
      )
    })

    test('A withdrawn assignment is never current: catalogue users don’t see it, and its Data Steward can’t manage it', async () => {
      await checked(
        change(identifiers.deprecatedWithTwoStewards, itemIds.secondSteward, {
          attributes: { withdrawnFlag: true }
        }),
        CHANGE
      )

      const asReader = bodyOf(
        await read(identifiers.deprecatedWithTwoStewards, users.catalogueUser)
      )
      const asWithdrawn = bodyOf(
        await read(identifiers.deprecatedWithTwoStewards, users.otherSteward)
      )

      expect(
        asReader.data.relationships.governanceAssignments.data.map(
          ({ id }) => id
        )
      ).toEqual([itemIds.deprecatedOwner, itemIds.deprecatedSteward])
      expect(asWithdrawn.data.meta.permissions.canManage).toBe(false)
    })

    test('a Data Owner from the same date as a withdrawn one can be added', async () => {
      await checked(
        change(identifiers.draft, itemIds.owner, {
          attributes: { withdrawnFlag: true }
        }),
        CHANGE
      )

      const response = await checked(
        add(
          identifiers.draft,
          owner('otherSteward', { effectiveFromDate: '2026-01-01' }),
          { ifMatch: '"2"' }
        ),
        ADD
      )

      expect(response.statusCode).toBe(201)
    })

    test('withdrawing one already withdrawn changes nothing (D40)', async () => {
      await checked(
        change(identifiers.draft, itemIds.owner, {
          attributes: { withdrawnFlag: true }
        }),
        CHANGE
      )

      const response = await checked(
        change(
          identifiers.draft,
          itemIds.owner,
          { attributes: { withdrawnFlag: true } },
          { ifMatch: '"2"' }
        ),
        CHANGE
      )

      expect(response.headers.etag).toBe('"2"')
      expect(await historyOf(identifiers.draft)).toHaveLength(1)
    })
  })

  describe('Q42, BQ26: a deprecated data asset keeps a Data Owner and a Data Steward on every day from today on', () => {
    test.each([
      [
        'ending its only Data Owner',
        itemIds.deprecatedOwner,
        { effectiveToDate: daysFromToday(60) },
        'DEPRECATED_NEEDS_DATA_OWNER'
      ],
      [
        'withdrawing its only Data Owner',
        itemIds.deprecatedOwner,
        { withdrawnFlag: true },
        'DEPRECATED_NEEDS_DATA_OWNER'
      ],
      [
        'ending its only Data Steward next month',
        itemIds.deprecatedSteward,
        { effectiveToDate: daysFromToday(31) },
        'DEPRECATED_NEEDS_DATA_STEWARD'
      ],
      [
        'withdrawing its only Data Steward',
        itemIds.deprecatedSteward,
        { withdrawnFlag: true },
        'DEPRECATED_NEEDS_DATA_STEWARD'
      ]
    ])(
      '%s gets 409 %s, and nothing is saved',
      async (_scenario, id, attributes, code) => {
        const response = await checked(
          change(identifiers.deprecated, id, { attributes }),
          CHANGE
        )

        expect(response.statusCode).toBe(409)
        expect(codesOf(response)).toEqual([code])
        expect(
          (await stored(identifiers.deprecated)).systemRevisionNumber
        ).toBe(1)
      }
    )

    test('ending a Data Owner with a new one planned from later than the next day gets 409 DEPRECATED_DATA_OWNER_GAP', async () => {
      await insertDataAssets(server.db, {
        ...(await stored(identifiers.deprecated)),
        _id: newId(),
        identifier: 'DA88893',
        titleName: 'Example deprecated with a planned owner',
        governanceAssignments: [
          ...(await storedAssignments(identifiers.deprecated)),
          assignmentWithId(
            itemIds.secondSteward,
            seeded.personIds.otherSteward,
            'DATA_OWNER',
            { from: '2099-01-01' }
          )
        ].map((item) =>
          item._id.toHexString() === itemIds.deprecatedOwner
            ? { ...item, effectiveToDate: new Date('2098-12-31T00:00:00.000Z') }
            : item
        )
      })

      const response = await checked(
        change('DA88893', itemIds.deprecatedOwner, {
          attributes: { effectiveToDate: daysFromToday(30) }
        }),
        CHANGE
      )

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['DEPRECATED_DATA_OWNER_GAP'])
    })

    test('ending one of 2 Data Stewards next month is saved, and it stays deprecated', async () => {
      const response = await checked(
        change(identifiers.deprecatedWithTwoStewards, itemIds.secondSteward, {
          attributes: { effectiveToDate: daysFromToday(31) }
        }),
        CHANGE
      )

      expect(response.statusCode).toBe(200)
      expect(bodyOf(response).meta).toEqual({ returnedToDraft: false })
      expect(
        (await stored(identifiers.deprecatedWithTwoStewards))
          .publicationStateCode
      ).toBe('DEPRECATED')
    })
  })

  describe('Only a catalogue administrator assigns governance roles (Q24)', () => {
    test.each([
      ['no token', identifiers.published, null, 401, undefined],
      [
        'no catalogue role',
        identifiers.published,
        NO_ROLE_USER,
        403,
        'FORBIDDEN'
      ],
      [
        'only the DataOwner role',
        identifiers.published,
        users.dataOwnerOnly,
        403,
        'FORBIDDEN'
      ],
      [
        'a catalogue user',
        identifiers.published,
        users.catalogueUser,
        403,
        'FORBIDDEN'
      ],
      [
        'its Data Owner, who is a data steward elsewhere',
        identifiers.published,
        users.owner,
        403,
        'ASK_CATALOGUE_ADMINISTRATOR'
      ],
      [
        'its current Data Steward',
        identifiers.draft,
        users.steward,
        403,
        'ASK_CATALOGUE_ADMINISTRATOR'
      ],
      [
        'a data steward who can’t see the draft',
        identifiers.draft,
        users.otherSteward,
        404,
        'NOT_FOUND'
      ]
    ])(
      'adding one as %s gets %i %s, and nothing is saved',
      async (_who, identifier, as, status, code) => {
        const response = await checked(
          add(identifier, steward('otherSteward'), { as }),
          ADD
        )

        expect(response.statusCode).toBe(status)
        if (code) {
          expect(codesOf(response)).toEqual([code])
        }
        expect((await stored(identifier)).systemRevisionNumber).toBe(1)
      }
    )

    test('a data steward is told to ask a catalogue administrator before their request is checked', async () => {
      const response = await checked(
        change(
          identifiers.draft,
          itemIds.steward,
          { attributes: { effectiveToDate: 'not a date' } },
          { as: users.steward }
        ),
        CHANGE
      )

      expect(response.statusCode).toBe(403)
      expect(bodyOf(response).errors[0]).toMatchObject({
        code: 'ASK_CATALOGUE_ADMINISTRATOR',
        detail:
          'Ask a catalogue administrator to change who is responsible for this data asset'
      })
    })

    test('a catalogue administrator who also holds DataSteward acts as an administrator', async () => {
      await checked(
        add(identifiers.draft, steward('otherSteward'), {
          as: users.administratorAndSteward
        }),
        ADD
      )

      expect((await historyOf(identifiers.draft))[0].madeByRoleCode).toBe(
        'CATALOGUE_ADMINISTRATOR'
      )
    })

    test('without If-Match it gets 428, and with an old one 412', async () => {
      const missing = await checked(
        add(identifiers.draft, steward('otherSteward'), { ifMatch: null }),
        ADD
      )
      const old = await checked(
        change(
          identifiers.draft,
          itemIds.steward,
          { attributes: { effectiveToDate: daysFromToday(1) } },
          { ifMatch: '"2"' }
        ),
        CHANGE
      )

      expect(missing.statusCode).toBe(428)
      expect(codesOf(missing)).toEqual(['REVISION_REQUIRED'])
      expect(old.statusCode).toBe(412)
      expect(codesOf(old)).toEqual(['REVISION_MISMATCH'])
      expect((await stored(identifiers.draft)).systemRevisionNumber).toBe(1)
    })

    test('a retired data asset can’t change: 409 RETIRED_IS_READ_ONLY', async () => {
      const response = await checked(
        change(identifiers.retired, itemIds.retiredOwner, {
          attributes: { effectiveToDate: daysFromToday(1) }
        }),
        CHANGE
      )

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['RETIRED_IS_READ_ONLY'])
    })
  })
})
