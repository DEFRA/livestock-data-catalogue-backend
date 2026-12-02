import { collectionNames } from '#/database/collection-names.js'
import {
  insertDataAssets,
  resetDataAssets,
  seedOrganisationAndPeople,
  sender,
  startDataAssetServer,
  stopDataAssetServer,
  users
} from '#test/helpers/data-assets.js'
import { insertGovernanceRecords } from '#test/helpers/governance.js'
import { expectResponseToMatchOpenApi } from '#test/helpers/openapi.js'
import {
  addressOf,
  identifiers,
  operations,
  publicationCatalogue
} from '#test/helpers/publication.js'

vi.mock('@defra/hapi-auth-oidc', async () =>
  (await import('#test/helpers/web-identity.js')).hapiAuthOidcStandIn()
)

const READ = operations.readChecks
const CHECKS = 'publication-checks'
const DISTRIBUTION = 'distributions/00000000-0000-4000-8000-000000000611'

function bodyOf(response) {
  return JSON.parse(response.payload)
}

describe('#data assets: publication checks (S26)', () => {
  let server
  let stub
  let send
  let seeded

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

  afterAll(async () => {
    await stopDataAssetServer(server)
  })

  async function readChecks(identifier, as = users.steward) {
    const response = await send({
      ...READ,
      url: addressOf(identifier, CHECKS),
      as
    })
    await expectResponseToMatchOpenApi(response, READ)
    return response
  }

  async function outstandingOf(identifier) {
    const response = await readChecks(identifier)
    expect(response.statusCode).toBe(200)
    return bodyOf(response).data.attributes.outstandingChecks
  }

  // Changes one of the steward's complete drafts straight in the database
  async function changeReadyDraft(update) {
    await server.db
      .collection(collectionNames.dataAssets)
      .updateOne({ identifier: identifiers.readyDraft }, update)
  }

  describe('a data asset steward reads them', () => {
    test('a complete draft with a Data Custodian has nothing outstanding', async () => {
      const response = await readChecks(identifiers.readyDraft)

      expect(response.statusCode).toBe(200)
      expect(response.headers.etag).toBe('"1"')
      expect(bodyOf(response)).toEqual({
        data: {
          type: 'publicationChecks',
          id: identifiers.readyDraft,
          attributes: { outstandingChecks: [], recommendations: [] }
        }
      })
    })

    test('a missing Data Custodian Organisation is a recommendation, not a blocker', async () => {
      const response = await readChecks(identifiers.noCustodianDraft)

      expect(bodyOf(response).data.attributes).toEqual({
        outstandingChecks: [],
        recommendations: [
          {
            code: 'DATA_CUSTODIAN_RECOMMENDED',
            detail: 'A Data Custodian is recommended',
            member: 'custodians'
          }
        ]
      })
    })

    test('Save a draft with mandatory metadata still missing: every outstanding check is reported at once, each naming its member', async () => {
      expect(await outstandingOf(identifiers.emptyDraft)).toEqual([
        ...[
          ['accessRightsDescription', 'Access Rights Description'],
          ['provenanceDescription', 'Provenance Description'],
          ['creator', 'Creator'],
          ['creationDate', 'Creation Date'],
          ['modificationDate', 'Modification Date'],
          ['validFromDate', 'Valid From Date'],
          ['dataAssetType', 'Data Asset Type'],
          ['domain', 'Domain'],
          ['lifecycleState', 'Lifecycle State'],
          ['updateFrequency', 'Update Frequency']
        ].map(([member, name]) => ({
          code: 'ATTRIBUTE_OUTSTANDING',
          detail: `${name} is outstanding`,
          member
        })),
        {
          code: 'CATEGORY_REQUIRED',
          detail: 'At least one Category is required',
          member: 'categories'
        },
        {
          code: 'KEYWORD_REQUIRED',
          detail: 'At least one Keyword is required',
          member: 'keywords'
        },
        {
          code: 'JURISDICTION_REQUIRED',
          detail: 'At least one Jurisdiction is required',
          member: 'jurisdictions'
        },
        {
          code: 'DATA_OWNER_REQUIRED',
          detail: 'Exactly one current Data Owner is required',
          member: 'governanceAssignments'
        },
        {
          code: 'DISTRIBUTION_REQUIRED',
          detail: 'At least one Distribution is required',
          member: 'distributions'
        },
        {
          code: 'INFORMATION_ASSET_REQUIRED',
          detail: 'Security Classification and Retention Period are required',
          member: 'informationAsset'
        }
      ])
    })

    test.each([
      ['Data Asset Type', 'dataAssetTypeCode', 'dataAssetType'],
      ['Domain', 'domainCode', 'domain'],
      ['Lifecycle State', 'lifecycleStateCode', 'lifecycleState'],
      ['Update Frequency', 'updateFrequencyCode', 'updateFrequency']
    ])(
      '%s is required for publication (S08, S09, S10, S12)',
      async (name, field, member) => {
        await changeReadyDraft({ $unset: { [field]: '' } })

        expect(await outstandingOf(identifiers.readyDraft)).toEqual([
          {
            code: 'ATTRIBUTE_OUTSTANDING',
            detail: `${name} is outstanding`,
            member
          }
        ])
      }
    )

    test.each([
      ['Category', 'categoryCodes', 'CATEGORY_REQUIRED', 'categories'],
      ['Keyword', 'keywordIds', 'KEYWORD_REQUIRED', 'keywords'],
      [
        'Jurisdiction',
        'jurisdictionCodes',
        'JURISDICTION_REQUIRED',
        'jurisdictions'
      ]
    ])(
      'At least one %s is required for publication (S13, S14, S15)',
      async (name, field, code, member) => {
        await changeReadyDraft({ $set: { [field]: [] } })

        expect(await outstandingOf(identifiers.readyDraft)).toEqual([
          { code, detail: `At least one ${name} is required`, member }
        ])
      }
    )

    test('Governance needed for publication: a Data Owner and a Data Steward are outstanding, a custodian only recommended (S17)', async () => {
      await changeReadyDraft({
        $set: { governanceAssignments: [], custodians: [] }
      })

      // With no Data Steward, only a catalogue administrator manages it
      const response = await readChecks(
        identifiers.readyDraft,
        users.administrator
      )
      const { outstandingChecks, recommendations } =
        bodyOf(response).data.attributes

      expect(outstandingChecks.map(({ code }) => code)).toEqual([
        'DATA_OWNER_REQUIRED',
        'DATA_STEWARD_REQUIRED'
      ])
      expect(recommendations.map(({ code }) => code)).toEqual([
        'DATA_CUSTODIAN_RECOMMENDED'
      ])
    })

    test.each([
      [
        'Distribution Type',
        'distributionTypeCode',
        'DISTRIBUTION_ATTRIBUTE_OUTSTANDING',
        'Distribution "Example governance API": Distribution Type is outstanding',
        'distributionType'
      ],
      [
        'Access Method',
        'accessMethodCode',
        'DISTRIBUTION_ATTRIBUTE_OUTSTANDING',
        'Distribution "Example governance API": Access Method is outstanding',
        'accessMethod'
      ],
      [
        'Authentication Method',
        'authenticationMethodCode',
        'DISTRIBUTION_ATTRIBUTE_OUTSTANDING',
        'Distribution "Example governance API": Authentication Method is outstanding',
        'authenticationMethod'
      ],
      [
        'Distribution Format',
        'distributionFormatCode',
        'DISTRIBUTION_FORMAT_REQUIRED',
        'Distribution "Example governance API" needs a Format',
        'distributionFormat'
      ],
      [
        'Licence',
        'licenceCode',
        'DISTRIBUTION_LICENCE_REQUIRED',
        'Distribution "Example governance API" needs a Licence',
        'licence'
      ]
    ])(
      "a distribution's %s is required for publication (S19 to S23)",
      async (_name, field, code, detail, member) => {
        await changeReadyDraft({ $unset: { [`distributions.0.${field}`]: '' } })

        expect(await outstandingOf(identifiers.readyDraft)).toEqual([
          { code, detail, member: `${DISTRIBUTION}/${member}` }
        ])
      }
    )

    test('Record an explicit value where normal licensing does not apply: NOT_APPLICABLE meets the check (S23)', async () => {
      await changeReadyDraft({
        $set: { 'distributions.0.licenceCode': 'NOT_APPLICABLE' }
      })

      expect(await outstandingOf(identifiers.readyDraft)).toEqual([])
    })

    test('at least one Distribution is required for publication (Q21)', async () => {
      await changeReadyDraft({ $set: { distributions: [] } })

      expect(await outstandingOf(identifiers.readyDraft)).toEqual([
        {
          code: 'DISTRIBUTION_REQUIRED',
          detail: 'At least one Distribution is required',
          member: 'distributions'
        }
      ])
    })

    test('Security Classification and Retention Period are required for publication (S25)', async () => {
      await changeReadyDraft({ $unset: { informationAssetId: '' } })

      expect(await outstandingOf(identifiers.readyDraft)).toEqual([
        {
          code: 'INFORMATION_ASSET_REQUIRED',
          detail: 'Security Classification and Retention Period are required',
          member: 'informationAsset'
        }
      ])
    })

    test('a first publication before the Creation Date is a date conflict, because today becomes the Acceptance Date (A10)', async () => {
      expect(await outstandingOf(identifiers.futureDraft)).toEqual([
        {
          code: 'DATES_CONFLICT',
          detail: 'Acceptance Date cannot be before Creation Date',
          member: 'acceptanceDate'
        }
      ])
    })

    test('a draft published before keeps its Acceptance Date, which is not checked against today (Q29)', async () => {
      expect(await outstandingOf(identifiers.returnedDraft)).toEqual([])
    })

    test('answers 304 to If-None-Match with its current ETag', async () => {
      const response = await send({
        ...READ,
        url: addressOf(identifiers.readyDraft, CHECKS),
        as: users.steward,
        headers: { 'if-none-match': '"1"' }
      })

      expect(response.statusCode).toBe(304)
      await expectResponseToMatchOpenApi(response, READ)
      expect(response.headers.etag).toBe('"1"')
    })

    test('a catalogue administrator reads the checks of any data asset', async () => {
      const response = await readChecks(
        identifiers.hiddenDraft,
        users.administrator
      )

      expect(response.statusCode).toBe(200)
      expect(bodyOf(response).data.id).toBe(identifiers.hiddenDraft)
    })
  })

  describe('only managers read them', () => {
    test('no token gets 401', async () => {
      const response = await send({
        ...READ,
        url: addressOf(identifiers.readyDraft, CHECKS)
      })

      expect(response.statusCode).toBe(401)
      await expectResponseToMatchOpenApi(response, READ)
    })

    test.each([
      ['no catalogue role', { ...users.catalogueUser, roles: [] }],
      ['only the DataOwner role', users.dataOwnerOnly],
      ['a catalogue user', users.catalogueUser]
    ])('%s gets 403 FORBIDDEN', async (_who, as) => {
      const response = await readChecks(identifiers.published, as)

      expect(response.statusCode).toBe(403)
      expect(bodyOf(response).errors[0].code).toBe('FORBIDDEN')
    })

    test('a data steward who is not a current Data Steward of a published data asset gets 403 FORBIDDEN', async () => {
      const response = await readChecks(
        identifiers.otherPublished,
        users.steward
      )

      expect(response.statusCode).toBe(403)
      expect(bodyOf(response).errors[0].code).toBe('FORBIDDEN')
    })

    test('the Data Owner, who is not its Data Steward, gets 403 FORBIDDEN (Q40)', async () => {
      const response = await readChecks(identifiers.published, users.owner)

      expect(response.statusCode).toBe(403)
    })

    test.each([
      ["someone else's draft", identifiers.hiddenDraft],
      ["someone else's retired data asset", identifiers.hiddenRetired],
      ['an unknown identifier', identifiers.unknown],
      ['an identifier in the wrong format', 'DA0000I']
    ])(
      '%s gets 404, so a hidden one is never revealed',
      async (_what, identifier) => {
        const response = await readChecks(identifier)

        expect(response.statusCode).toBe(404)
        expect(bodyOf(response).errors[0].code).toBe('NOT_FOUND')
      }
    )
  })
})
