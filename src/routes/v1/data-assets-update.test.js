import { ClientSession, Collection, MongoServerError } from 'mongodb'

import { collectionNames } from '#/database/collection-names.js'
import { todayInLondon } from '#/repositories/business-dates.js'
import { idFromText, newId } from '#/repositories/ids.js'
import { validDocument } from '#test/helpers/catalogue-documents.js'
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
  storedAssignment,
  storedDataAsset,
  users
} from '#test/helpers/data-assets.js'
import { expectResponseToMatchOpenApi } from '#test/helpers/openapi.js'

vi.mock('@defra/hapi-auth-oidc', async () =>
  (await import('#test/helpers/web-identity.js')).hapiAuthOidcStandIn()
)

const UPDATE = Object.freeze({
  method: 'PATCH',
  path: `${LIST_ADDRESS}/{dataAssetIdentifier}`
})

const DRAFT = 'DA21111'
const PUBLISHED = 'DA31111'
const DEPRECATED = 'DA41111'
const RETIRED = 'DA51111'
const OTHER_DRAFT = 'DA61111'
const UNKNOWN_ID = '00000000-0000-4000-8000-0000000000ff'
const MAX_KEYWORDS = 30

function bodyOf(response) {
  return JSON.parse(response.payload)
}

function codesOf(response) {
  return bodyOf(response).errors.map(({ code }) => code)
}

function errorsOf(response) {
  return bodyOf(response).errors.map(({ code, source, meta }) => ({
    code,
    ...(source && { pointer: source.pointer }),
    ...(meta && { meta })
  }))
}

function link(type, id) {
  return { data: id === null ? null : { type, id } }
}

function links(type, ids) {
  return { data: ids.map((id) => ({ type, id })) }
}

function changeDocument(identifier, { attributes, relationships, data } = {}) {
  return {
    data: {
      type: 'dataAssets',
      id: identifier,
      ...(attributes && { attributes }),
      ...(relationships && { relationships }),
      ...data
    }
  }
}

function todayText() {
  return todayInLondon(new Date()).toISOString().slice(0, 10)
}

describe('#data assets: change a data asset’s details', () => {
  let server
  let stub
  let send
  let lines
  let organisationId
  let personIds
  // The records a data asset can link to
  let records

  beforeAll(async () => {
    ;({ server, stub } = await startDataAssetServer())
    send = sender(server)
    ;({ organisationId, personIds } = await seedOrganisationAndPeople(
      server.db,
      stub
    ))
    records = await insertLinkedRecords()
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

  async function insertLinkedRecords() {
    const keyword = (name) => ({
      ...validDocument(collectionNames.keywords),
      name,
      languageCode: 'en'
    })
    const inserted = {
      deliveryGroup: {
        ...validDocument(collectionNames.deliveryGroups),
        name: 'Example delivery group for changes',
        organisationId: idFromText(organisationId)
      },
      informationAsset: {
        ...validDocument(collectionNames.informationAssets),
        name: 'Example information asset for changes'
      },
      cattle: keyword('cattle'),
      sheep: keyword('sheep'),
      goats: keyword('goats')
    }
    await server.db
      .collection(collectionNames.deliveryGroups)
      .insertOne(inserted.deliveryGroup)
    await server.db
      .collection(collectionNames.informationAssets)
      .insertOne(inserted.informationAsset)
    await server.db
      .collection(collectionNames.keywords)
      .insertMany([inserted.cattle, inserted.sheep, inserted.goats])

    return Object.fromEntries(
      Object.entries(inserted).map(([name, { _id }]) => [
        name,
        _id.toHexString()
      ])
    )
  }

  function governance() {
    return [
      storedAssignment(personIds.owner, 'DATA_OWNER'),
      storedAssignment(personIds.steward, 'DATA_STEWARD')
    ]
  }

  // Everything the publication checks need (S26)
  function complete(identifier, publicationStateCode) {
    const full = validDocument(collectionNames.dataAssets)

    return storedDataAsset({
      identifier,
      organisationId,
      publicationStateCode,
      dataAssetTypeCode: 'TRANSACTIONAL_DATA',
      domainCode: 'ANIMAL',
      lifecycleStateCode: 'ACTIVE',
      updateFrequencyCode: 'DAILY',
      accessRightsDescription: 'Example access rights',
      provenanceDescription: 'Example provenance',
      creatorPersonId: idFromText(personIds.creator),
      creationDate: day('2026-01-05'),
      acceptanceDate: day('2026-02-01'),
      modificationDate: day('2026-10-30'),
      validFromDate: day('2026-01-05'),
      categoryCodes: ['MOVEMENT', 'CATTLE'],
      keywordIds: [idFromText(records.cattle)],
      jurisdictionCodes: ['GB-ENG'],
      informationAssetId: idFromText(records.informationAsset),
      distributions: full.distributions.map(
        ({ dataServiceId, ...distribution }) => distribution
      ),
      governanceAssignments: governance(),
      systemSearchWords: ['example', 'data', 'asset', 'cattle'],
      systemSearchKeywordWords: ['cattle']
    })
  }

  function catalogue() {
    return [
      storedDataAsset({
        identifier: DRAFT,
        organisationId,
        publicationStateCode: 'DRAFT',
        governanceAssignments: governance()
      }),
      complete(PUBLISHED, 'PUBLISHED'),
      complete(DEPRECATED, 'DEPRECATED'),
      storedDataAsset({
        identifier: RETIRED,
        organisationId,
        publicationStateCode: 'RETIRED',
        governanceAssignments: governance()
      }),
      storedDataAsset({
        identifier: OTHER_DRAFT,
        organisationId,
        publicationStateCode: 'DRAFT',
        governanceAssignments: [
          storedAssignment(personIds.otherSteward, 'DATA_STEWARD')
        ]
      })
    ]
  }

  function update(identifier, content = {}, options = {}) {
    const { as = users.steward, ifMatch = '"1"', payload } = options

    return send({
      ...UPDATE,
      url: `${LIST_ADDRESS}/${identifier}`,
      as,
      payload: payload ?? changeDocument(identifier, content),
      headers: ifMatch === null ? {} : { 'if-match': ifMatch }
    })
  }

  async function updated(identifier, content, options) {
    const response = await update(identifier, content, options)
    expect(response.statusCode).toBe(200)
    await expectResponseToMatchOpenApi(response, UPDATE)
    return { response, body: bodyOf(response) }
  }

  async function refused(identifier, content, options) {
    const response = await update(identifier, content, options)
    await expectResponseToMatchOpenApi(response, UPDATE)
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

  function read(identifier, as) {
    return send({ ...READ, url: `${LIST_ADDRESS}/${identifier}`, as })
  }

  describe('who can change a data asset (rules, section 2)', () => {
    test('a request with no token gets 401', async () => {
      const response = await refused(
        DRAFT,
        { attributes: { description: 'X' } },
        { as: null }
      )

      expect(response.statusCode).toBe(401)
    })

    test.each([
      ['a catalogue user', users.catalogueUser],
      ['a user with only the DataOwner role (Q40, BQ9)', users.dataOwnerOnly]
    ])('%s gets 403 FORBIDDEN, and nothing is saved', async (_who, as) => {
      const response = await refused(
        PUBLISHED,
        { attributes: { description: 'Example change' } },
        { as }
      )

      expect(response.statusCode).toBe(403)
      expect(codesOf(response)).toEqual(['FORBIDDEN'])
      expect((await stored(PUBLISHED)).systemRevisionNumber).toBe(1)
    })

    test('S17: Only a current Data Steward changes a Data Asset: its Data Owner gets 403 for a published one, and 404 for a draft they can’t see', async () => {
      const published = await refused(
        PUBLISHED,
        { attributes: { description: 'Example change' } },
        { as: users.owner }
      )
      const draft = await refused(
        DRAFT,
        { attributes: { description: 'Example change' } },
        { as: users.owner }
      )

      expect(published.statusCode).toBe(403)
      expect(codesOf(published)).toEqual(['FORBIDDEN'])
      expect(draft.statusCode).toBe(404)
      expect(codesOf(draft)).toEqual(['NOT_FOUND'])
    })

    test('a data steward who doesn’t manage it gets 403 for a published one and 404 for a draft, even with a body that isn’t valid', async () => {
      const published = await refused(
        PUBLISHED,
        { attributes: { colour: 'red' } },
        { as: users.otherSteward }
      )
      const draft = await refused(
        DRAFT,
        { attributes: { colour: 'red' } },
        { as: users.otherSteward }
      )

      expect(published.statusCode).toBe(403)
      expect(draft.statusCode).toBe(404)
    })

    test('a Data Steward whose assignment has ended no longer manages it', async () => {
      await server.db.collection(collectionNames.dataAssets).updateOne(
        { identifier: PUBLISHED },
        {
          $set: {
            governanceAssignments: [
              storedAssignment(personIds.owner, 'DATA_OWNER'),
              storedAssignment(personIds.steward, 'DATA_STEWARD', {
                to: '2026-06-30'
              })
            ]
          }
        }
      )

      const response = await refused(PUBLISHED, {
        attributes: { description: 'Example change' }
      })

      expect(response.statusCode).toBe(403)
    })

    test('a catalogue administrator changes any data asset, acting as a catalogue administrator', async () => {
      await updated(
        OTHER_DRAFT,
        { attributes: { description: 'Example change' } },
        { as: users.administrator }
      )

      const [entry] = await historyOf(OTHER_DRAFT)
      expect(entry.madeByRoleCode).toBe('CATALOGUE_ADMINISTRATOR')
      expect(entry.systemCreatedByUserId).toBe(users.administrator.oid)
    })

    test.each([
      ['an unknown identifier', 'DA9ZZZZ'],
      ['an identifier that isn’t one', 'DA1111I']
    ])('%s gets 404 NOT_FOUND', async (_scenario, identifier) => {
      const response = await refused(identifier, {
        attributes: { description: 'X' }
      })

      expect(response.statusCode).toBe(404)
      expect(codesOf(response)).toEqual(['NOT_FOUND'])
    })
  })

  describe('the state and the revision (rules, section 5, steps 2 and 3)', () => {
    test('S11: a retired data asset can’t change: 409 RETIRED_IS_READ_ONLY', async () => {
      const response = await refused(RETIRED, {
        attributes: { description: 'Example change' }
      })

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['RETIRED_IS_READ_ONLY'])
      expect((await stored(RETIRED)).description).toBe('A made-up data asset')
    })

    test('a change without If-Match gets 428 REVISION_REQUIRED, before its body is checked', async () => {
      const response = await refused(
        DRAFT,
        { attributes: { colour: 'red' } },
        { ifMatch: null }
      )

      expect(response.statusCode).toBe(428)
      expect(codesOf(response)).toEqual(['REVISION_REQUIRED'])
    })

    test.each([['"2"'], ['*'], ['W/"1"']])(
      'If-Match %s gets 412 REVISION_MISMATCH, and nothing is saved',
      async (ifMatch) => {
        const response = await refused(
          DRAFT,
          { attributes: { description: 'Example change' } },
          { ifMatch }
        )

        expect(response.statusCode).toBe(412)
        expect(codesOf(response)).toEqual(['REVISION_MISMATCH'])
        expect((await stored(DRAFT)).systemRevisionNumber).toBe(1)
      }
    )

    test('BD7: when 2 people change it at once, the second save without the latest revision gets 412 and nothing is overwritten', async () => {
      const responses = await Promise.all([
        update(DRAFT, { attributes: { description: 'First change' } }),
        update(
          DRAFT,
          { attributes: { description: 'Second change' } },
          { as: users.administrator }
        )
      ])

      const statuses = responses.map(({ statusCode }) => statusCode).sort()
      expect(statuses).toEqual([200, 412])
      const winner = responses.find(({ statusCode }) => statusCode === 200)
      const saved = await stored(DRAFT)
      expect(saved.description).toBe(bodyOf(winner).data.attributes.description)
      expect(saved.systemRevisionNumber).toBe(2)
      expect(await historyOf(DRAFT)).toHaveLength(1)
    })
  })

  describe('a change that isn’t valid (rules, section 5, steps 4 and 5)', () => {
    test('an unknown member gets 400 UNKNOWN_MEMBER', async () => {
      const response = await refused(DRAFT, {
        attributes: { purposeDescription: 'Example' }
      })

      expect(response.statusCode).toBe(400)
      expect(codesOf(response)).toEqual(['UNKNOWN_MEMBER'])
    })

    test('a body of another type gets 409 ID_MISMATCH', async () => {
      const response = await refused(
        DRAFT,
        {},
        {
          payload: {
            data: {
              type: 'organisations',
              id: DRAFT,
              attributes: { description: 'X' }
            }
          }
        }
      )

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['ID_MISMATCH'])
    })

    test('S05: A Data Asset Identifier cannot be changed: another id gets 409 IDENTIFIER_IS_GENERATED', async () => {
      const response = await refused(
        DRAFT,
        {},
        {
          payload: changeDocument('DA21112', {
            attributes: { description: 'X' }
          })
        }
      )

      expect(response.statusCode).toBe(409)
      expect(bodyOf(response).errors).toEqual([
        expect.objectContaining({
          status: '409',
          code: 'IDENTIFIER_IS_GENERATED',
          detail: 'Data Asset Identifiers are generated by the application',
          source: { pointer: '/data/id' }
        })
      ])
    })

    test('refuses every member only the service sets, each with its own 403, all at once, and saves nothing', async () => {
      const response = await refused(DRAFT, {
        attributes: {
          acceptanceDate: '2026-11-01',
          metadataDate: '2026-11-01',
          deletionDate: '2026-11-01'
        },
        relationships: {
          organisation: link('organisations', UNKNOWN_ID),
          publicationState: link('publicationStates', 'PUBLISHED'),
          distributions: links('distributions', []),
          governanceAssignments: links('dataAssetGovernanceAssignments', []),
          custodians: links('dataAssetCustodians', []),
          dataAssetRelationships: links('dataAssetRelationships', [])
        }
      })

      expect(response.statusCode).toBe(403)
      expect(errorsOf(response)).toEqual([
        {
          code: 'ACCEPTANCE_DATE_IS_SET_ON_PUBLISH',
          pointer: '/data/attributes/acceptanceDate'
        },
        { code: 'READ_ONLY', pointer: '/data/attributes/metadataDate' },
        { code: 'READ_ONLY', pointer: '/data/attributes/deletionDate' },
        {
          code: 'USE_PUBLISH',
          pointer: '/data/relationships/publicationState'
        },
        { code: 'READ_ONLY', pointer: '/data/relationships/distributions' },
        {
          code: 'READ_ONLY',
          pointer: '/data/relationships/governanceAssignments'
        },
        { code: 'READ_ONLY', pointer: '/data/relationships/custodians' },
        {
          code: 'READ_ONLY',
          pointer: '/data/relationships/dataAssetRelationships'
        },
        {
          code: 'OWNING_ORGANISATION_IS_FIXED',
          pointer: '/data/relationships/organisation'
        }
      ])
      expect((await stored(DRAFT)).systemRevisionNumber).toBe(1)
    })

    test('S11: Deprecate or retire through the actions: another publication state gets 403 USE_STATE_ACTIONS', async () => {
      const response = await refused(PUBLISHED, {
        relationships: {
          publicationState: link('publicationStates', 'DEPRECATED')
        }
      })

      expect(response.statusCode).toBe(403)
      expect(codesOf(response)).toEqual(['USE_STATE_ACTIONS'])
    })

    test('S06: Dates are dates, not dates and times: 400 NOT_A_DATE, and 400 NOT_A_REAL_DATE for 30 February', async () => {
      const response = await refused(DRAFT, {
        attributes: {
          creationDate: '2026-01-05T09:00:00Z',
          validFromDate: '2026-02-30',
          coverageStartDate: 20260101
        }
      })

      expect(response.statusCode).toBe(400)
      expect(errorsOf(response)).toEqual([
        { code: 'NOT_A_DATE', pointer: '/data/attributes/creationDate' },
        { code: 'NOT_A_REAL_DATE', pointer: '/data/attributes/validFromDate' },
        { code: 'NOT_A_DATE', pointer: '/data/attributes/coverageStartDate' }
      ])
    })

    test.each([
      [0, 'REVIEW_FREQUENCY_TOO_LOW'],
      [121, 'REVIEW_FREQUENCY_TOO_HIGH'],
      [6.5, 'INVALID_FORMAT'],
      ['6', 'INVALID_FORMAT']
    ])(
      'S06: Review frequency must be a whole number of months: %j gets 400 %s',
      async (reviewFrequencyMonthQuantity, code) => {
        const response = await refused(DRAFT, {
          attributes: { reviewFrequencyMonthQuantity }
        })

        expect(response.statusCode).toBe(400)
        expect(errorsOf(response)).toEqual([
          {
            code,
            pointer: '/data/attributes/reviewFrequencyMonthQuantity'
          }
        ])
      }
    )

    test('A8: 31 keywords get 400 TOO_MANY_ITEMS: "Enter 30 keywords or fewer"', async () => {
      const ids = Array.from({ length: MAX_KEYWORDS + 1 }, () =>
        newId().toHexString()
      )

      const response = await refused(DRAFT, {
        relationships: { keywords: links('keywords', ids) }
      })

      expect(response.statusCode).toBe(400)
      expect(bodyOf(response).errors).toEqual([
        {
          status: '400',
          code: 'TOO_MANY_ITEMS',
          title: 'Too many items',
          detail: 'Enter 30 keywords or fewer',
          source: { pointer: '/data/relationships/keywords/data' }
        }
      ])
    })

    test('more than 1,000 categories get 400 TOO_MANY_ITEMS', async () => {
      const codes = Array.from({ length: 1001 }, (_, index) => `C${index}`)

      const response = await refused(DRAFT, {
        relationships: { categories: links('categories', codes) }
      })

      expect(response.statusCode).toBe(400)
      expect(codesOf(response)).toEqual(['TOO_MANY_ITEMS'])
    })

    test.each([
      [
        'a title over 200 characters',
        { titleName: 'x'.repeat(201) },
        'TOO_LONG',
        'titleName'
      ],
      ['a blank title', { titleName: '   ' }, 'REQUIRED', 'titleName'],
      ['no description', { description: null }, 'REQUIRED', 'description'],
      [
        'a version over 200 characters',
        { versionNumber: 'x'.repeat(201) },
        'TOO_LONG',
        'versionNumber'
      ]
    ])('%s gets 400 %s', async (_scenario, attributes, code, member) => {
      const response = await refused(DRAFT, { attributes })

      expect(response.statusCode).toBe(400)
      expect(errorsOf(response)).toEqual([
        { code, pointer: `/data/attributes/${member}` }
      ])
    })
  })

  describe('S05: Rename a Data Asset', () => {
    test('renames it, and its identifier stays the same', async () => {
      const { body } = await updated(DRAFT, {
        attributes: { titleName: '  Example Renamed Movements  ' }
      })

      expect(body.data.id).toBe(DRAFT)
      expect(body.data.attributes.titleName).toBe('Example Renamed Movements')
    })

    test('Rename to another Data Asset’s title name is rejected, ignoring case: 409 TITLE_NAME_IN_USE', async () => {
      const response = await refused(DRAFT, {
        attributes: { titleName: `example DATA ASSET ${PUBLISHED}` }
      })

      expect(response.statusCode).toBe(409)
      expect(errorsOf(response)).toEqual([
        { code: 'TITLE_NAME_IN_USE', pointer: '/data/attributes/titleName' }
      ])
    })

    test('its own title in another case is a rename, not a title in use', async () => {
      const { body } = await updated(DRAFT, {
        attributes: { titleName: `EXAMPLE DATA ASSET ${DRAFT}` }
      })

      expect(body.data.attributes.titleName).toBe(`EXAMPLE DATA ASSET ${DRAFT}`)
    })

    test('a title another save takes at the same moment is refused by the unique index', async () => {
      const original = Collection.prototype.countDocuments
      vi.spyOn(Collection.prototype, 'countDocuments').mockImplementation(
        function (filter, ...rest) {
          // As if the other save took it just after this one looked
          if (filter?.titleName !== undefined) {
            return Promise.resolve(0)
          }
          return original.call(this, filter, ...rest)
        }
      )

      const response = await refused(DRAFT, {
        attributes: { titleName: `Example data asset ${PUBLISHED}` }
      })

      expect(response.statusCode).toBe(409)
      expect(codesOf(response)).toEqual(['TITLE_NAME_IN_USE'])
    })

    test('S11: the publication state stays what it was after an immaterial change, even on a draft', async () => {
      const { body } = await updated(DRAFT, {
        attributes: { versionNumber: '2.0' }
      })

      expect(body.data.relationships.publicationState.data.id).toBe('DRAFT')
    })
  })

  describe('S06: Record standard metadata on a Data Asset', () => {
    test('Record the descriptive metadata: access rights, provenance, its creator (a registered person) and spatial coverage', async () => {
      const { response, body } = await updated(DRAFT, {
        attributes: {
          accessRightsDescription: 'Example: on request',
          provenanceDescription: 'Example: from the movements service',
          spatialCoverageDescription: 'Example: Great Britain'
        },
        relationships: { creator: link('people', personIds.creator) }
      })

      expect(response.headers.etag).toBe('"2"')
      expect(body.data.attributes).toMatchObject({
        accessRightsDescription: 'Example: on request',
        provenanceDescription: 'Example: from the movements service',
        spatialCoverageDescription: 'Example: Great Britain'
      })
      expect(body.data.relationships.creator).toEqual(
        link('people', personIds.creator)
      )
      expect(body.meta).toEqual({ returnedToDraft: false })
    })

    test('Save a draft with mandatory metadata still missing: it’s saved', async () => {
      const { body } = await updated(DRAFT, {
        attributes: { versionNumber: '1.0' }
      })

      expect(body.data.attributes.versionNumber).toBe('1.0')
      expect(body.data.attributes).not.toHaveProperty('accessRightsDescription')
    })

    test('Record the period of validity and the period the data covers; without an end date there is no end', async () => {
      await updated(DRAFT, {
        attributes: {
          validFromDate: '2026-01-01',
          validToDate: '2026-12-31',
          coverageStartDate: '2025-01-01',
          coverageEndDate: '2025-12-31'
        }
      })

      const { body } = await updated(
        DRAFT,
        { attributes: { validToDate: null } },
        { ifMatch: '"2"' }
      )

      expect(body.data.attributes).toMatchObject({
        validFromDate: '2026-01-01',
        coverageStartDate: '2025-01-01',
        coverageEndDate: '2025-12-31'
      })
      expect(body.data.attributes).not.toHaveProperty('validToDate')
      expect(await stored(DRAFT)).not.toHaveProperty('validToDate')
    })

    test.each([
      [
        { creationDate: '2026-02-01', modificationDate: '2026-01-31' },
        'modificationDate',
        'Modification Date cannot be before Creation Date'
      ],
      [
        { validFromDate: '2026-02-01', validToDate: '2026-01-31' },
        'validToDate',
        'Valid To Date cannot be before Valid From Date'
      ],
      [
        { coverageStartDate: '2026-02-01', coverageEndDate: '2026-01-31' },
        'coverageEndDate',
        'Coverage End Date cannot be before Coverage Start Date'
      ],
      [
        { lastReviewedDate: '2026-02-01', nextReviewDate: '2026-01-31' },
        'nextReviewDate',
        'Next Review Date cannot be before Last Reviewed Date'
      ]
    ])(
      'Dates must be logically coherent: %j gets 422 DATE_ORDER',
      async (attributes, member, detail) => {
        const response = await refused(DRAFT, { attributes })

        expect(response.statusCode).toBe(422)
        expect(bodyOf(response).errors).toEqual([
          expect.objectContaining({
            code: 'DATE_ORDER',
            detail,
            source: { pointer: `/data/attributes/${member}` }
          })
        ])
        expect((await stored(DRAFT)).systemRevisionNumber).toBe(1)
      }
    )

    test('dates are checked with the stored ones: a Creation Date after the stored Modification Date gets 422', async () => {
      const response = await refused(PUBLISHED, {
        attributes: { creationDate: '2026-11-01' }
      })

      expect(response.statusCode).toBe(422)
      expect(errorsOf(response)).toEqual([
        { code: 'DATE_ORDER', pointer: '/data/attributes/creationDate' },
        { code: 'DATE_ORDER', pointer: '/data/attributes/creationDate' }
      ])
    })

    test('Acceptance Date is not entered by the data steward: 403 ACCEPTANCE_DATE_IS_SET_ON_PUBLISH', async () => {
      const response = await refused(DRAFT, {
        attributes: { acceptanceDate: '2026-11-01' }
      })

      expect(response.statusCode).toBe(403)
      expect(codesOf(response)).toEqual(['ACCEPTANCE_DATE_IS_SET_ON_PUBLISH'])
    })

    test('Creator, Last Reviewed By and Approved By are registered People: anything else gets 404 CHOOSE_REGISTERED_PERSON, each at once', async () => {
      const response = await refused(DRAFT, {
        relationships: {
          creator: link('people', 'APHA'),
          lastReviewedBy: link('people', UNKNOWN_ID),
          approvedBy: link('people', personIds.administrator)
        }
      })

      expect(response.statusCode).toBe(404)
      expect(errorsOf(response)).toEqual([
        {
          code: 'CHOOSE_REGISTERED_PERSON',
          pointer: '/data/relationships/creator'
        },
        {
          code: 'CHOOSE_REGISTERED_PERSON',
          pointer: '/data/relationships/lastReviewedBy'
        }
      ])
    })

    test('maintain review information: the last review, who did it, who approved it, the next review and how often', async () => {
      const { body } = await updated(DRAFT, {
        attributes: {
          lastReviewedDate: '2026-11-01',
          nextReviewDate: '2027-05-01',
          reviewFrequencyMonthQuantity: 6
        },
        relationships: {
          lastReviewedBy: link('people', personIds.steward),
          approvedBy: link('people', personIds.administrator)
        }
      })

      expect(body.data.attributes).toMatchObject({
        lastReviewedDate: '2026-11-01',
        nextReviewDate: '2027-05-01',
        reviewFrequencyMonthQuantity: 6
      })
      expect(body.data.relationships.approvedBy).toEqual(
        link('people', personIds.administrator)
      )
    })

    test('Metadata Date is set when the catalogue metadata changes: today, on every saved change', async () => {
      const { body } = await updated(DRAFT, {
        attributes: { spatialCoverageDescription: 'Example: Wales' }
      })

      expect(body.data.attributes.metadataDate).toBe(todayText())
      expect((await stored(DRAFT)).metadataDate).toEqual(
        todayInLondon(new Date())
      )
    })

    test('blank optional text removes the value, as null does, so a cleared field never keeps its old value', async () => {
      await updated(DRAFT, {
        attributes: { accessRightsDescription: 'Example', versionNumber: '1' }
      })

      const { body } = await updated(
        DRAFT,
        { attributes: { accessRightsDescription: '   ', versionNumber: '' } },
        { ifMatch: '"2"' }
      )

      expect(body.data.attributes).not.toHaveProperty('accessRightsDescription')
      expect(body.data.attributes).not.toHaveProperty('versionNumber')
    })
  })

  describe('S07: Link a Data Asset to a Delivery Group', () => {
    test('Link a Data Asset to a Delivery Group: its owning organisation is unchanged', async () => {
      const { body } = await updated(DRAFT, {
        relationships: {
          deliveryGroup: link('deliveryGroups', records.deliveryGroup)
        }
      })

      expect(body.data.relationships.deliveryGroup).toEqual(
        link('deliveryGroups', records.deliveryGroup)
      )
      expect(body.data.relationships.organisation).toEqual(
        link('organisations', organisationId)
      )
    })

    test('Remove the Delivery Group link', async () => {
      await updated(DRAFT, {
        relationships: {
          deliveryGroup: link('deliveryGroups', records.deliveryGroup)
        }
      })

      const { body } = await updated(
        DRAFT,
        { relationships: { deliveryGroup: link('deliveryGroups', null) } },
        { ifMatch: '"2"' }
      )

      expect(body.data.relationships).not.toHaveProperty('deliveryGroup')
      expect(await stored(DRAFT)).not.toHaveProperty('deliveryGroupId')
    })

    test('The Delivery Group link is optional: a published Data Asset with none still saves a change', async () => {
      expect(await stored(PUBLISHED)).not.toHaveProperty('deliveryGroupId')

      const { body } = await updated(PUBLISHED, {
        attributes: { description: 'Example description without a group' }
      })

      expect(body.data.attributes.description).toBe(
        'Example description without a group'
      )
      expect(body.data.relationships).not.toHaveProperty('deliveryGroup')
    })

    test('A Data Asset links to at most one Delivery Group: a list of them is refused and nothing is saved', async () => {
      const response = await refused(DRAFT, {
        relationships: {
          deliveryGroup: links('deliveryGroups', [
            records.deliveryGroup,
            UNKNOWN_ID
          ])
        }
      })

      expect(response.statusCode).toBe(400)
      expect(errorsOf(response)).toEqual([
        {
          code: 'INVALID_FORMAT',
          pointer: '/data/relationships/deliveryGroup/data'
        }
      ])
      expect(await stored(DRAFT)).not.toHaveProperty('deliveryGroupId')
    })

    test.each([
      ['an unknown one', UNKNOWN_ID],
      ['one that isn’t an ID', 'X']
    ])(
      'Reject an unknown Delivery Group: %s gets 404 UNKNOWN_DELIVERY_GROUP',
      async (_scenario, id) => {
        const response = await refused(DRAFT, {
          relationships: { deliveryGroup: link('deliveryGroups', id) }
        })

        expect(response.statusCode).toBe(404)
        expect(errorsOf(response)).toEqual([
          {
            code: 'UNKNOWN_DELIVERY_GROUP',
            pointer: '/data/relationships/deliveryGroup'
          }
        ])
      }
    )
  })

  describe('S08 to S12: classify a Data Asset', () => {
    test.each([['MASTER_DATA'], ['REFERENCE_DATA'], ['TRANSACTIONAL_DATA']])(
      'S08: Classify a Data Asset as %s',
      async (code) => {
        const { body } = await updated(DRAFT, {
          relationships: { dataAssetType: link('dataAssetTypes', code) }
        })

        expect(body.data.relationships.dataAssetType).toEqual(
          link('dataAssetTypes', code)
        )
      }
    )

    test.each([
      ['ANIMAL'],
      ['HOLDING'],
      ['DISEASE_AND_TESTING'],
      ['IMPORT_AND_EXPORT'],
      ['REFERENCE_DATA']
    ])('S09: Classify a Data Asset by Domain: %s', async (code) => {
      const { body } = await updated(DRAFT, {
        relationships: { domain: link('domains', code) }
      })

      expect(body.data.relationships.domain).toEqual(link('domains', code))
    })

    test('S09: A Data Asset has one Domain: a list of them is refused and nothing is saved', async () => {
      const response = await refused(DRAFT, {
        relationships: { domain: links('domains', ['ANIMAL', 'HOLDING']) }
      })

      expect(response.statusCode).toBe(400)
      expect(errorsOf(response)).toEqual([
        {
          code: 'INVALID_FORMAT',
          pointer: '/data/relationships/domain/data'
        }
      ])
      expect(await stored(DRAFT)).not.toHaveProperty('domainCode')
    })

    test.each([['IN_DEVELOPMENT'], ['ACTIVE'], ['DEPRECATED'], ['RETIRED']])(
      'S10: Record the lifecycle state %s, which never sets the publication state',
      async (code) => {
        const { body } = await updated(DRAFT, {
          relationships: {
            lifecycleState: link('dataAssetLifecycleStates', code)
          }
        })

        expect(body.data.relationships.lifecycleState).toEqual(
          link('dataAssetLifecycleStates', code)
        )
        expect(body.data.relationships.publicationState.data.id).toBe('DRAFT')
      }
    )

    test.each([
      ['REAL_TIME'],
      ['DAILY'],
      ['WEEKLY'],
      ['MONTHLY'],
      ['QUARTERLY'],
      ['ANNUALLY'],
      ['IRREGULAR'],
      ['NOT_UPDATED']
    ])('S12: Record the update frequency %s', async (code) => {
      const { body } = await updated(DRAFT, {
        relationships: { updateFrequency: link('updateFrequencies', code) }
      })

      expect(body.data.relationships.updateFrequency).toEqual(
        link('updateFrequencies', code)
      )
    })

    test.each([
      [
        'dataAssetType',
        'dataAssetTypes',
        'API',
        '"API" is not a recognised Data Asset Type'
      ],
      ['domain', 'domains', 'WEATHER', '"WEATHER" is not a recognised Domain'],
      [
        'lifecycleState',
        'dataAssetLifecycleStates',
        'ARCHIVED',
        '"ARCHIVED" is not a recognised Data Asset Lifecycle State'
      ],
      [
        'updateFrequency',
        'updateFrequencies',
        'HOURLY',
        '"HOURLY" is not a recognised Update Frequency'
      ]
    ])(
      'Reject an unknown %s: 404 UNKNOWN_CODE, in the story’s words',
      async (name, type, code, detail) => {
        const response = await refused(DRAFT, {
          relationships: { [name]: link(type, code) }
        })

        expect(response.statusCode).toBe(404)
        expect(bodyOf(response).errors).toEqual([
          expect.objectContaining({
            code: 'UNKNOWN_CODE',
            detail,
            source: { pointer: `/data/relationships/${name}` }
          })
        ])
      }
    )

    test('a link removed with data: null is gone', async () => {
      const { body } = await updated(PUBLISHED, {
        relationships: { domain: link('domains', null) }
      })

      expect(body.data.relationships).not.toHaveProperty('domain')
    })
  })

  describe('S13 to S15: categories, keywords and jurisdictions', () => {
    test('S13: Assign several Categories; the same Category is assigned once', async () => {
      const { body } = await updated(DRAFT, {
        relationships: {
          categories: links('categories', ['CATTLE', 'MOVEMENT', 'CATTLE'])
        }
      })

      expect(body.data.relationships.categories).toEqual(
        links('categories', ['CATTLE', 'MOVEMENT'])
      )
    })

    test('S13: Remove a Category: the list is replaced without it', async () => {
      const { body } = await updated(PUBLISHED, {
        relationships: { categories: links('categories', ['MOVEMENT']) }
      })

      expect(body.data.relationships.categories).toEqual(
        links('categories', ['MOVEMENT'])
      )
    })

    test('S13 and S15: Reject an unknown Category and Jurisdiction: 404 UNKNOWN_CODE, pointing at each', async () => {
      const response = await refused(DRAFT, {
        relationships: {
          categories: links('categories', ['CATTLE', 'WEATHER']),
          jurisdictions: links('jurisdictions', ['FR', 'GB-ENG'])
        }
      })

      expect(response.statusCode).toBe(404)
      expect(bodyOf(response).errors).toEqual([
        expect.objectContaining({
          code: 'UNKNOWN_CODE',
          detail: '"WEATHER" is not a recognised Category',
          source: { pointer: '/data/relationships/categories/data/1' }
        }),
        expect.objectContaining({
          code: 'UNKNOWN_CODE',
          detail: '"FR" is not a recognised Jurisdiction',
          source: { pointer: '/data/relationships/jurisdictions/data/0' }
        })
      ])
    })

    test('S14: link keywords found or added first; the same Keyword is added once', async () => {
      const { body } = await updated(DRAFT, {
        relationships: {
          keywords: links('keywords', [
            records.cattle,
            records.sheep,
            records.cattle
          ])
        }
      })

      expect(body.data.relationships.keywords).toEqual(
        links('keywords', [records.cattle, records.sheep])
      )
      const saved = await stored(DRAFT)
      expect(saved.systemSearchKeywordWords).toEqual(['cattle', 'sheep'])
      expect(saved.systemSearchWords).toEqual(
        expect.arrayContaining(['cattle', 'sheep'])
      )
    })

    test('S14: Remove a Keyword: the list is replaced without it', async () => {
      const { body } = await updated(DRAFT, {
        relationships: { keywords: links('keywords', []) }
      })

      expect(body.data.relationships).not.toHaveProperty('keywords')
    })

    test('S14: a keyword that doesn’t exist gets 404 UNKNOWN_KEYWORD, pointing at it', async () => {
      const response = await refused(DRAFT, {
        relationships: {
          keywords: links('keywords', [records.cattle, UNKNOWN_ID, 'cattle'])
        }
      })

      expect(response.statusCode).toBe(404)
      expect(errorsOf(response)).toEqual([
        {
          code: 'UNKNOWN_KEYWORD',
          pointer: '/data/relationships/keywords/data/1'
        },
        {
          code: 'UNKNOWN_KEYWORD',
          pointer: '/data/relationships/keywords/data/2'
        }
      ])
    })

    test('S14: keyword IDs that aren’t IDs at all get 404 UNKNOWN_KEYWORD, without reading the keywords', async () => {
      const find = vi.spyOn(Collection.prototype, 'find')

      const response = await refused(DRAFT, {
        relationships: { keywords: links('keywords', ['cattle']) }
      })

      expect(response.statusCode).toBe(404)
      expect(codesOf(response)).toEqual(['UNKNOWN_KEYWORD'])
      expect(
        find.mock.contexts.filter(
          ({ collectionName }) => collectionName === collectionNames.keywords
        )
      ).toEqual([])
    })

    test('S15: Record several Jurisdictions; the same Jurisdiction is recorded once', async () => {
      const { body } = await updated(DRAFT, {
        relationships: {
          jurisdictions: links('jurisdictions', ['GB-ENG', 'GB-WLS', 'GB-ENG'])
        }
      })

      expect(body.data.relationships.jurisdictions).toEqual(
        links('jurisdictions', ['GB-ENG', 'GB-WLS'])
      )
    })
  })

  describe('S25: Link a Data Asset to its Information Asset', () => {
    test('Link a Data Asset to an Information Asset, at most one', async () => {
      const { body } = await updated(DRAFT, {
        relationships: {
          informationAsset: link('informationAssets', records.informationAsset)
        }
      })

      expect(body.data.relationships.informationAsset).toEqual(
        link('informationAssets', records.informationAsset)
      )
    })

    test('an information asset that doesn’t exist gets 404 UNKNOWN_INFORMATION_ASSET', async () => {
      const response = await refused(DRAFT, {
        relationships: {
          informationAsset: link('informationAssets', UNKNOWN_ID)
        }
      })

      expect(response.statusCode).toBe(404)
      expect(codesOf(response)).toEqual(['UNKNOWN_INFORMATION_ASSET'])
    })
  })

  test('reports every unknown code and record at once', async () => {
    const response = await refused(DRAFT, {
      relationships: {
        domain: link('domains', 'WEATHER'),
        updateFrequency: link('updateFrequencies', 'HOURLY'),
        creator: link('people', 'APHA'),
        deliveryGroup: link('deliveryGroups', UNKNOWN_ID),
        informationAsset: link('informationAssets', UNKNOWN_ID),
        keywords: links('keywords', [UNKNOWN_ID])
      }
    })

    expect(response.statusCode).toBe(404)
    expect(codesOf(response)).toEqual([
      'UNKNOWN_CODE',
      'UNKNOWN_CODE',
      'CHOOSE_REGISTERED_PERSON',
      'UNKNOWN_DELIVERY_GROUP',
      'UNKNOWN_INFORMATION_ASSET',
      'UNKNOWN_KEYWORD'
    ])
  })

  test('the changed data asset shows its relationships, as its manager sees them (A3)', async () => {
    await server.db.collection(collectionNames.dataAssets).updateOne(
      { identifier: DRAFT },
      {
        $set: {
          relationships: [
            {
              _id: idFromText('00000000-0000-4000-8000-000000000901'),
              targetResourceIdentifier: PUBLISHED,
              relationshipTypeCode: 'DERIVED_FROM'
            },
            {
              _id: idFromText('00000000-0000-4000-8000-000000000902'),
              targetResourceIdentifier: OTHER_DRAFT,
              relationshipTypeCode: 'RELATED_TO'
            }
          ]
        }
      }
    )

    const { body } = await updated(DRAFT, {
      attributes: { versionNumber: '2' }
    })

    expect(body.data.relationships.dataAssetRelationships).toEqual(
      links('dataAssetRelationships', [
        '00000000-0000-4000-8000-000000000901',
        '00000000-0000-4000-8000-000000000902'
      ])
    )
  })

  describe('Q41: a material change sends a published data asset back to Draft', () => {
    test('S11: A material change sends a published entry back to Draft: catalogue users can’t see it, and the history gets a CHANGED and a RETURNED_TO_DRAFT entry', async () => {
      const { body } = await updated(PUBLISHED, {
        attributes: { description: 'Example new description' }
      })

      expect(body.meta).toEqual({ returnedToDraft: true })
      expect(body.data.relationships.publicationState.data.id).toBe('DRAFT')
      expect(body.data.meta.permissions).toMatchObject({
        canPublish: true,
        canDeprecate: false
      })
      expect((await read(PUBLISHED, users.catalogueUser)).statusCode).toBe(404)
      const history = await historyOf(PUBLISHED)
      expect(history.map(({ changeTypeCode }) => changeTypeCode)).toEqual([
        'CHANGED',
        'RETURNED_TO_DRAFT'
      ])
      expect(
        history[1].systemCreatedDateTime - history[0].systemCreatedDateTime
      ).toBe(1)
      expect(history[1].attributeChanges).toEqual([
        {
          attributeName: 'publicationState',
          previousValue: 'PUBLISHED',
          newValue: 'DRAFT'
        }
      ])
    })

    test('S10: changing the lifecycle state of a published data asset is material, so it goes back to Draft (BQ21)', async () => {
      const { body } = await updated(PUBLISHED, {
        relationships: {
          lifecycleState: link('dataAssetLifecycleStates', 'DEPRECATED')
        }
      })

      expect(body.meta.returnedToDraft).toBe(true)
      expect(body.data.relationships.publicationState.data.id).toBe('DRAFT')
    })

    test('S11: A change that isn’t material keeps a published entry published: a review, catalogue users still see it, and no history entry', async () => {
      const { body } = await updated(PUBLISHED, {
        attributes: {
          lastReviewedDate: '2026-11-15',
          spatialCoverageDescription: 'Example: England'
        },
        relationships: {
          deliveryGroup: link('deliveryGroups', records.deliveryGroup)
        }
      })

      expect(body.meta).toEqual({ returnedToDraft: false })
      expect(body.data.relationships.publicationState.data.id).toBe('PUBLISHED')
      expect(body.data.attributes.metadataDate).toBe(todayText())
      expect((await read(PUBLISHED, users.catalogueUser)).statusCode).toBe(200)
      expect(await historyOf(PUBLISHED)).toEqual([])
    })
  })

  describe('Q42: a deprecated data asset stays deprecated', () => {
    test('S11: A deprecated entry can be changed and stays deprecated, visible, with a history entry', async () => {
      const { body } = await updated(DEPRECATED, {
        attributes: { description: 'Example new description' },
        relationships: { keywords: links('keywords', [records.goats]) }
      })

      expect(body.meta).toEqual({ returnedToDraft: false })
      expect(body.data.relationships.publicationState.data.id).toBe(
        'DEPRECATED'
      )
      expect((await read(DEPRECATED, users.catalogueUser)).statusCode).toBe(200)
      expect(await historyOf(DEPRECATED)).toHaveLength(1)
    })

    test('a change that would make it newly fail a publication check is refused with 409 DEPRECATED_MUST_STAY_COMPLETE, one error for each, and nothing is saved', async () => {
      const response = await refused(DEPRECATED, {
        attributes: { accessRightsDescription: null },
        relationships: {
          keywords: links('keywords', []),
          informationAsset: link('informationAssets', null)
        }
      })

      expect(response.statusCode).toBe(409)
      expect(bodyOf(response).errors).toEqual([
        expect.objectContaining({
          code: 'DEPRECATED_MUST_STAY_COMPLETE',
          detail:
            'Catalogue users can still see this data asset, so it must keep everything it needs to be published: Access Rights Description is outstanding',
          meta: { member: 'accessRightsDescription' }
        }),
        expect.objectContaining({ meta: { member: 'keywords' } }),
        expect.objectContaining({ meta: { member: 'informationAsset' } })
      ])
      const saved = await stored(DEPRECATED)
      expect(saved.systemRevisionNumber).toBe(1)
      expect(saved.accessRightsDescription).toBe('Example access rights')
      expect(await historyOf(DEPRECATED)).toEqual([])
    })
  })

  describe('D40: no change', () => {
    test('saving the values it already has changes nothing: the same revision, no history entry, no new Metadata Date, and a published data asset stays published', async () => {
      const before = await stored(PUBLISHED)

      const { response, body } = await updated(PUBLISHED, {
        attributes: {
          description: before.description,
          creationDate: '2026-01-05'
        },
        relationships: {
          categories: links('categories', ['CATTLE', 'MOVEMENT']),
          domain: link('domains', 'ANIMAL'),
          deliveryGroup: link('deliveryGroups', null)
        }
      })

      expect(response.headers.etag).toBe('"1"')
      expect(body.meta).toEqual({ returnedToDraft: false })
      expect(body.data.relationships.publicationState.data.id).toBe('PUBLISHED')
      const after = await stored(PUBLISHED)
      expect(after.systemRevisionNumber).toBe(1)
      expect(after.metadataDate).toEqual(before.metadataDate)
      expect(await historyOf(PUBLISHED)).toEqual([])
      expect(auditEventsIn(lines)).toEqual([])
    })
  })

  describe('the change history and audit (A9, BD6)', () => {
    test('a history entry holds who made the change, the role they acted in, when, and each material member’s full old and new values', async () => {
      await updated(PUBLISHED, {
        attributes: {
          titleName: 'Example Renamed Movements',
          modificationDate: '2026-11-30',
          lastReviewedDate: '2026-11-30'
        },
        relationships: {
          domain: link('domains', 'HOLDING'),
          creator: link('people', personIds.steward),
          categories: links('categories', ['MOVEMENT', 'SHEEP']),
          keywords: links('keywords', [records.sheep])
        }
      })

      const [changed] = await historyOf(PUBLISHED)
      expect(changed).toEqual({
        _id: expect.anything(),
        dataAssetId: expect.anything(),
        changeTypeCode: 'CHANGED',
        madeByRoleCode: 'DATA_STEWARD',
        attributeChanges: [
          {
            attributeName: 'titleName',
            previousValue: `Example data asset ${PUBLISHED}`,
            newValue: 'Example Renamed Movements'
          },
          {
            attributeName: 'modificationDate',
            previousValue: day('2026-10-30'),
            newValue: day('2026-11-30')
          },
          {
            attributeName: 'domain',
            previousValue: 'ANIMAL',
            newValue: 'HOLDING'
          },
          {
            attributeName: 'creator',
            previousValue: idFromText(personIds.creator),
            newValue: idFromText(personIds.steward)
          }
        ],
        itemChanges: [
          {
            memberName: 'categories',
            changeKindCode: 'REMOVED',
            code: 'CATTLE'
          },
          { memberName: 'categories', changeKindCode: 'ADDED', code: 'SHEEP' },
          {
            memberName: 'keywords',
            changeKindCode: 'REMOVED',
            itemId: idFromText(records.cattle),
            itemName: 'cattle'
          },
          {
            memberName: 'keywords',
            changeKindCode: 'ADDED',
            itemId: idFromText(records.sheep),
            itemName: 'sheep'
          }
        ],
        systemCreatedDateTime: expect.any(Date),
        systemCreatedByUserId: users.steward.oid
      })
    })

    test('a saved change sends one audit event and logs one line, with the identifier and the material members, never the title', async () => {
      await updated(PUBLISHED, {
        attributes: { titleName: 'Example Secret Title' },
        relationships: {
          deliveryGroup: link('deliveryGroups', records.deliveryGroup)
        }
      })

      expect(auditEventsIn(lines)).toEqual([
        expect.objectContaining({
          event: expect.objectContaining({ action: 'data-asset-changed' }),
          user: { id: users.steward.oid, roles: ['DATA_STEWARD'] },
          dataAsset: { id: PUBLISHED },
          change: { memberNames: ['titleName', 'publicationState'] }
        })
      ])
      expect(logLinesIn(lines, 'Data asset changed')).toEqual([
        expect.objectContaining({ dataAsset: { id: PUBLISHED } })
      ])
      expect(lines.join('\n')).not.toContain('Example Secret Title')
    })

    test('a change that isn’t material is audited without member names', async () => {
      await updated(PUBLISHED, { attributes: { versionNumber: '3' } })

      const [event] = auditEventsIn(lines)
      expect(event.event.action).toBe('data-asset-changed')
      expect(event).not.toHaveProperty('change')
    })

    test('a rename is found by search with its new title (the search words are made again)', async () => {
      await updated(DRAFT, {
        attributes: { titleName: 'Example Zebra Crossings' }
      })

      const saved = await stored(DRAFT)
      expect(saved.systemSearchTitleWords).toEqual([
        'example',
        'zebra',
        'crossings'
      ])
      expect(saved.systemSearchWords).toEqual(
        expect.arrayContaining(['zebra', 'made', 'up'])
      )
    })

    test('a change to the description keeps the keywords in the search words', async () => {
      await updated(PUBLISHED, {
        attributes: { description: 'Example ruminant records' }
      })

      const saved = await stored(PUBLISHED)
      expect(saved.systemSearchKeywordWords).toEqual(['cattle'])
      expect(saved.systemSearchWords).toEqual(
        expect.arrayContaining(['ruminant', 'cattle'])
      )
    })
  })

  describe('when MongoDB can’t say whether a commit was saved', () => {
    // MongoDB's code for an operation that ran out of time
    const MAX_TIME_MS_EXPIRED = 50

    function commitOutcomeUnknown({ save }) {
      const original = ClientSession.prototype.commitTransaction
      vi.spyOn(ClientSession.prototype, 'commitTransaction').mockImplementation(
        async function () {
          await (save ? original.call(this) : this.abortTransaction())
          throw new MongoServerError({
            message: 'Example: the commit outcome is unknown',
            code: MAX_TIME_MS_EXPIRED,
            errorLabels: ['UnknownTransactionCommitResult']
          })
        }
      )
    }

    test('answers 200 for a change it finds was saved', async () => {
      commitOutcomeUnknown({ save: true })

      const { body } = await updated(DRAFT, {
        attributes: { description: 'Example change' }
      })

      expect(body.data.attributes.description).toBe('Example change')
      expect(await historyOf(DRAFT)).toHaveLength(1)
    })

    test('answers 500 for a change it finds wasn’t saved, so the user can try again', async () => {
      commitOutcomeUnknown({ save: false })

      const response = await refused(DRAFT, {
        attributes: { description: 'Example change' }
      })

      expect(response.statusCode).toBe(500)
      expect((await stored(DRAFT)).systemRevisionNumber).toBe(1)
    })

    test('saves neither the change nor its history entry when the history write fails', async () => {
      const original = Collection.prototype.insertMany
      vi.spyOn(Collection.prototype, 'insertMany').mockImplementation(function (
        ...args
      ) {
        if (this.collectionName === collectionNames.dataAssetChanges) {
          throw new Error('Example failure')
        }
        return original.apply(this, args)
      })

      const response = await refused(DRAFT, {
        attributes: { description: 'Example change' }
      })

      expect(response.statusCode).toBe(500)
      expect((await stored(DRAFT)).description).toBe('A made-up data asset')
      expect(await historyOf(DRAFT)).toEqual([])
    })
  })
})

describe('#data assets: the rate limit comes first', () => {
  let server
  let send

  beforeAll(async () => {
    let stub
    ;({ server, stub } = await startDataAssetServer({
      RATE_LIMIT_CHANGES_PER_MINUTE: '1'
    }))
    send = sender(server)
    await seedOrganisationAndPeople(server.db, stub)
  })

  beforeEach(() => {
    captureStdout()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await stopDataAssetServer(server)
  })

  const changes = {
    'a PATCH': (identifier) => ({
      ...UPDATE,
      url: `${LIST_ADDRESS}/${identifier}`,
      payload: changeDocument(identifier, { attributes: { description: 'X' } })
    }),
    'adding a relationship': (identifier) => ({
      method: 'POST',
      url: `${LIST_ADDRESS}/${identifier}/data-asset-relationships`,
      operation: {
        method: 'POST',
        path: `${LIST_ADDRESS}/{dataAssetIdentifier}/data-asset-relationships`
      },
      payload: {
        data: {
          type: 'dataAssetRelationships',
          attributes: { targetResourceIdentifier: 'DA11112' },
          relationships: {
            relationshipType: {
              data: { type: 'relationshipTypes', id: 'RELATED_TO' }
            }
          }
        }
      }
    }),
    'removing a relationship': (identifier) => ({
      method: 'DELETE',
      url: `${LIST_ADDRESS}/${identifier}/data-asset-relationships/${UNKNOWN_ID}`,
      operation: {
        method: 'DELETE',
        path: `${LIST_ADDRESS}/{dataAssetIdentifier}/data-asset-relationships/{relationshipId}`
      }
    })
  }

  test.each([
    ['a PATCH', users.steward],
    ['adding a relationship', users.otherSteward],
    ['removing a relationship', users.administrator]
  ])(
    '%s over the limit gets 429 before the data asset is read or anything is checked',
    async (name, as) => {
      const changeOf = (identifier) => {
        const { operation, ...request } = changes[name](identifier)
        return {
          operation: operation ?? UPDATE,
          response: send({
            ...request,
            as,
            headers: { 'if-match': '"1"' }
          })
        }
      }
      // The first change is counted, whatever its answer
      await changeOf('DA9ZZZY').response
      const findOne = vi.spyOn(Collection.prototype, 'findOne')

      const { operation, response: refusal } = changeOf('DA9ZZZZ')
      const response = await refusal

      expect(response.statusCode).toBe(429)
      await expectResponseToMatchOpenApi(response, operation)
      expect(
        findOne.mock.contexts.filter(
          ({ collectionName }) => collectionName === collectionNames.dataAssets
        )
      ).toEqual([])
    }
  )
})
