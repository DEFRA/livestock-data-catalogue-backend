import { collectionNames } from '#/database/collection-names.js'
import {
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
  storedDataAsset,
  users
} from '#test/helpers/data-assets.js'
import {
  custodianWithId,
  daysFromToday,
  governanceCatalogue,
  identifiers,
  insertGovernanceRecords,
  itemIds,
  link,
  newCustodianDocument,
  operations,
  periodChangeDocument
} from '#test/helpers/governance.js'
import { expectResponseToMatchOpenApi } from '#test/helpers/openapi.js'

vi.mock('@defra/hapi-auth-oidc', async () =>
  (await import('#test/helpers/web-identity.js')).hapiAuthOidcStandIn()
)

const ADD = operations.addCustodian
const CHANGE = operations.changeCustodian
const CUSTODIANS_TYPE = 'dataAssetCustodians'
const UNKNOWN_ORGANISATION_ID = '00000000-0000-4000-8000-0000000000ff'
const MAX_CUSTODIANS = 50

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

describe('#data assets: Data Custodians (S17, BQ13)', () => {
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

  async function add(identifier, payload, options = {}) {
    const { as = users.administrator, ifMatch = '"1"' } = options
    const response = await send({
      ...ADD,
      url: `${LIST_ADDRESS}/${identifier}/custodians`,
      as,
      payload,
      headers: headersFor(ifMatch)
    })
    await expectResponseToMatchOpenApi(response, ADD)
    return response
  }

  async function change(identifier, id, content, options = {}) {
    const { as = users.administrator, ifMatch = '"1"', payload } = options
    const response = await send({
      ...CHANGE,
      url: `${LIST_ADDRESS}/${identifier}/custodians/${id}`,
      as,
      payload: payload ?? periodChangeDocument(CUSTODIANS_TYPE, id, content),
      headers: headersFor(ifMatch)
    })
    await expectResponseToMatchOpenApi(response, CHANGE)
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
      .find({ dataAssetId: _id }, { sort: { systemCreatedDateTime: 1 } })
      .toArray()
  }

  function organisationCustodian(attributes) {
    return newCustodianDocument({
      organisationId: seeded.organisationId,
      ...(attributes && { attributes })
    })
  }

  describe('S17: Assign an Organisation as Data Custodian', () => {
    test('201 with the custodian, meta.returnedToDraft, the data asset’s new ETag and no Location header', async () => {
      const response = await add(
        identifiers.draft,
        organisationCustodian({
          effectiveFromDate: daysFromToday(0),
          effectiveToDate: daysFromToday(365)
        })
      )

      expect(response.statusCode).toBe(201)
      expect(response.headers.etag).toBe('"2"')
      expect(response.headers.location).toBeUndefined()
      expect(bodyOf(response)).toEqual({
        data: {
          type: CUSTODIANS_TYPE,
          id: expect.stringMatching(/^[\da-f-]{36}$/),
          attributes: {
            effectiveFromDate: daysFromToday(0),
            effectiveToDate: daysFromToday(365),
            withdrawnFlag: false
          },
          relationships: {
            organisation: link('organisations', seeded.organisationId)
          }
        },
        meta: { returnedToDraft: false }
      })
      const { custodians } = await stored(identifiers.draft)
      expect(custodians).toHaveLength(2)
      expect(custodians[1].organisationId.toHexString()).toBe(
        seeded.organisationId
      )
    })

    test('several Data Custodians can be current together, and catalogue users see the current ones', async () => {
      await add(identifiers.deprecated, organisationCustodian())
      await add(
        identifiers.deprecated,
        newCustodianDocument({
          organisationId: seeded.records.custodianOrganisation
        }),
        { ifMatch: '"2"' }
      )

      const response = await send({
        ...READ,
        url: `${LIST_ADDRESS}/${identifiers.deprecated}?include=custodians`,
        as: users.catalogueUser
      })
      await expectResponseToMatchOpenApi(response, READ)
      expect(bodyOf(response).data.relationships.custodians.data).toHaveLength(
        2
      )
    })

    test('is a material change: one CHANGED history entry with the organisation’s ID, an audit event and one log line', async () => {
      const { data } = bodyOf(
        await add(identifiers.draft, organisationCustodian())
      )

      const [entry] = await historyOf(identifiers.draft)
      expect(entry).toMatchObject({
        changeTypeCode: 'CHANGED',
        madeByRoleCode: 'CATALOGUE_ADMINISTRATOR',
        itemChanges: [
          {
            memberName: 'custodians',
            changeKindCode: 'ADDED',
            effectiveFromDate: day(daysFromToday(0))
          }
        ]
      })
      expect(entry.itemChanges[0].organisationId.toHexString()).toBe(
        seeded.organisationId
      )
      expect(auditEventsIn(lines)).toEqual([
        expect.objectContaining({
          event: expect.objectContaining({ action: 'data-custodian-added' }),
          dataAsset: { id: identifiers.draft },
          dataCustodian: { id: data.id },
          change: { memberNames: ['custodians'] }
        })
      ])
      expect(logLinesIn(lines, 'Data custodian added')).toHaveLength(1)
    })

    test('Q41: adding one to a published data asset sends it back to Draft', async () => {
      const response = await add(identifiers.published, organisationCustodian())

      expect(bodyOf(response).meta).toEqual({ returnedToDraft: true })
    })

    test.each([
      ['a person', link('people', '00000000-0000-4000-8000-0000000000a1')],
      ['a delivery group', link('deliveryGroups', UNKNOWN_ORGANISATION_ID)]
    ])(
      'A Data Custodian must be an Organisation: %s gets 422 CUSTODIAN_MUST_BE_ORGANISATION',
      async (_scenario, organisation) => {
        const response = await add(
          identifiers.draft,
          newCustodianDocument({ organisation })
        )

        expect(response.statusCode).toBe(422)
        expect(errorsOf(response)).toEqual([
          ['CUSTODIAN_MUST_BE_ORGANISATION', '/data/relationships/organisation']
        ])
        expect((await stored(identifiers.draft)).custodians).toHaveLength(1)
      }
    )

    test.each([
      ['an unknown organisation', UNKNOWN_ORGANISATION_ID],
      ['an ID that isn’t a UUID', 'APHA']
    ])(
      'Reject an unknown custodian Organisation: %s gets 404 UNKNOWN_ORGANISATION',
      async (_scenario, organisationId) => {
        const response = await add(
          identifiers.draft,
          newCustodianDocument({ organisationId })
        )

        expect(response.statusCode).toBe(404)
        expect(errorsOf(response)).toEqual([
          ['UNKNOWN_ORGANISATION', '/data/relationships/organisation']
        ])
      }
    )

    test('the same organisation from the same date gets 409 CUSTODIAN_ALREADY_FROM_DATE', async () => {
      const response = await add(
        identifiers.draft,
        newCustodianDocument({
          organisationId: seeded.records.custodianOrganisation,
          attributes: { effectiveFromDate: '2026-01-01' }
        })
      )

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['CUSTODIAN_ALREADY_FROM_DATE'])
    })

    test('Reject an effective to date before the effective from date: 422 DATE_ORDER', async () => {
      const response = await add(
        identifiers.draft,
        organisationCustodian({
          effectiveFromDate: daysFromToday(1),
          effectiveToDate: daysFromToday(0)
        })
      )

      expect(response.statusCode).toBe(422)
      expect(errorsOf(response)).toEqual([
        ['DATE_ORDER', '/data/attributes/effectiveToDate']
      ])
    })

    test('A8: a data asset with 50 custodians gets 409 LIST_FULL', async () => {
      await insertDataAssets(
        server.db,
        storedDataAsset({
          identifier: 'DA89211',
          organisationId: seeded.organisationId,
          publicationStateCode: 'DRAFT',
          custodians: Array.from({ length: MAX_CUSTODIANS }, (_, index) =>
            custodianWithId(
              `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
              seeded.records.custodianOrganisation,
              { from: '2025-01-01' }
            )
          )
        })
      )

      const response = await add('DA89211', organisationCustodian())

      expect(response.statusCode).toBe(409)
      expect(bodyOf(response).errors[0]).toMatchObject({
        code: 'LIST_FULL',
        detail: 'A data asset can have up to 50 data custodians'
      })
    })

    test('an id gets 403 READ_ONLY, and a type that isn’t the address’s 409 ID_MISMATCH', async () => {
      const document = organisationCustodian()
      const withId = await add(identifiers.draft, {
        data: { ...document.data, id: itemIds.unknown }
      })
      const otherType = await add(identifiers.draft, {
        data: { ...document.data, type: 'dataAssetGovernanceAssignments' }
      })

      expect(withId.statusCode).toBe(403)
      expect(codesOf(withId)).toEqual(['READ_ONLY'])
      expect(codesOf(otherType)).toEqual(['ID_MISMATCH'])
    })
  })

  describe('S17: Change the Data Custodian: end one, add another', () => {
    test('ending one: 200 with its end date; the history records the change', async () => {
      const response = await change(identifiers.draft, itemIds.custodian, {
        attributes: { effectiveToDate: daysFromToday(30) }
      })

      expect(response.statusCode).toBe(200)
      expect(response.headers.etag).toBe('"2"')
      expect(bodyOf(response)).toEqual({
        data: {
          type: CUSTODIANS_TYPE,
          id: itemIds.custodian,
          attributes: {
            effectiveFromDate: '2026-01-01',
            effectiveToDate: daysFromToday(30),
            withdrawnFlag: false
          },
          relationships: {
            organisation: link(
              'organisations',
              seeded.records.custodianOrganisation
            )
          }
        },
        meta: { returnedToDraft: false }
      })
      const [entry] = await historyOf(identifiers.draft)
      expect(entry.itemChanges).toEqual([
        expect.objectContaining({
          memberName: 'custodians',
          changeKindCode: 'CHANGED',
          attributeChanges: [
            {
              attributeName: 'effectiveToDate',
              previousValue: null,
              newValue: day(daysFromToday(30))
            }
          ]
        })
      ])
      expect(auditEventsIn(lines)).toEqual([
        expect.objectContaining({
          event: expect.objectContaining({ action: 'data-custodian-changed' }),
          dataCustodian: { id: itemIds.custodian }
        })
      ])
    })

    test('then adding another from the next day', async () => {
      await change(identifiers.draft, itemIds.custodian, {
        attributes: { effectiveToDate: daysFromToday(30) }
      })
      const response = await add(
        identifiers.draft,
        organisationCustodian({ effectiveFromDate: daysFromToday(31) }),
        { ifMatch: '"2"' }
      )

      expect(response.statusCode).toBe(201)
      expect((await stored(identifiers.draft)).custodians).toHaveLength(2)
    })

    test('BQ13: withdrawing a mistaken one keeps it, and it’s never current', async () => {
      const response = await change(
        identifiers.published,
        itemIds.publishedCustodian,
        { attributes: { withdrawnFlag: true } }
      )

      expect(response.statusCode).toBe(200)
      expect(bodyOf(response).data.attributes.withdrawnFlag).toBe(true)
      expect(bodyOf(response).meta).toEqual({ returnedToDraft: true })
      const { custodians } = await stored(identifiers.published)
      expect(custodians).toEqual([
        expect.objectContaining({ withdrawnFlag: true })
      ])
      const [entry] = await historyOf(identifiers.published)
      expect(entry.itemChanges[0].changeKindCode).toBe('WITHDRAWN')
    })

    test('D40: the end date it already has changes nothing', async () => {
      await change(identifiers.draft, itemIds.custodian, {
        attributes: { effectiveToDate: daysFromToday(30) }
      })
      const response = await change(
        identifiers.draft,
        itemIds.custodian,
        { attributes: { effectiveToDate: daysFromToday(30) } },
        { ifMatch: '"2"' }
      )

      expect(response.statusCode).toBe(200)
      expect(response.headers.etag).toBe('"2"')
      expect(await historyOf(identifiers.draft)).toHaveLength(1)
    })

    test('Reject an effective to date before the effective from date: 422 DATE_ORDER', async () => {
      const response = await change(identifiers.draft, itemIds.custodian, {
        attributes: { effectiveToDate: '2025-12-31' }
      })

      expect(response.statusCode).toBe(422)
      expect(codesOf(response)).toEqual(['DATE_ORDER'])
    })

    test('an end date can’t be removed, and the organisation and start date never change: 403 READ_ONLY', async () => {
      const response = await change(identifiers.draft, itemIds.custodian, {
        attributes: { effectiveToDate: null, effectiveFromDate: '2026-02-01' },
        relationships: {
          organisation: link('organisations', seeded.organisationId)
        }
      })

      expect(response.statusCode).toBe(403)
      expect(errorsOf(response)).toEqual([
        ['READ_ONLY', '/data/attributes/effectiveFromDate'],
        ['READ_ONLY', '/data/attributes/effectiveToDate'],
        ['READ_ONLY', '/data/relationships/organisation']
      ])
    })

    test('a custodian from another data asset gets 404', async () => {
      const response = await change(
        identifiers.draft,
        itemIds.publishedCustodian,
        { attributes: { effectiveToDate: daysFromToday(1) } }
      )

      expect(response.statusCode).toBe(404)
    })

    test('on a data asset with no custodians, any custodian gets 404', async () => {
      const response = await change(identifiers.deprecated, itemIds.custodian, {
        attributes: { effectiveToDate: daysFromToday(1) }
      })

      expect(response.statusCode).toBe(404)
      expect(codesOf(response)).toEqual(['NOT_FOUND'])
    })
  })

  describe('Only a catalogue administrator assigns Data Custodians (Q24)', () => {
    test.each([
      ['no token', identifiers.published, null, 401, undefined],
      [
        'a catalogue user',
        identifiers.published,
        users.catalogueUser,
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
        'its current Data Steward',
        identifiers.published,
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
      'adding one as %s gets %i %s',
      async (_who, identifier, as, status, code) => {
        const response = await add(identifier, organisationCustodian(), { as })

        expect(response.statusCode).toBe(status)
        if (code) {
          expect(codesOf(response)).toEqual([code])
        }
        expect((await stored(identifier)).systemRevisionNumber).toBe(1)
      }
    )

    test('ending one as its current Data Steward gets 403 ASK_CATALOGUE_ADMINISTRATOR', async () => {
      const response = await change(
        identifiers.draft,
        itemIds.custodian,
        { attributes: { effectiveToDate: daysFromToday(1) } },
        { as: users.steward }
      )

      expect(codesOf(response)).toEqual(['ASK_CATALOGUE_ADMINISTRATOR'])
    })

    test('without If-Match it gets 428, and with an old one 412', async () => {
      const missing = await add(identifiers.draft, organisationCustodian(), {
        ifMatch: null
      })
      const old = await change(
        identifiers.draft,
        itemIds.custodian,
        { attributes: { effectiveToDate: daysFromToday(1) } },
        { ifMatch: '"2"' }
      )

      expect(missing.statusCode).toBe(428)
      expect(old.statusCode).toBe(412)
    })

    test('a retired data asset can’t change: 409 RETIRED_IS_READ_ONLY', async () => {
      const response = await add(identifiers.retired, organisationCustodian())

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['RETIRED_IS_READ_ONLY'])
    })
  })
})
