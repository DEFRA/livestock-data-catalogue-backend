import { LockManager } from 'mongo-locks'
import { Double, Long } from 'mongodb'

import { connectToTestDatabase } from '#test/helpers/test-database.js'
import { validDocument } from '#test/helpers/catalogue-documents.js'
import { catalogueCollections } from '#/database/catalogue-collections.js'
import { setUpDatabase } from '#/database/set-up.js'
import { newId } from '#/repositories/ids.js'
import { sortedByTitleOptions } from '#/repositories/query-options.js'

const DOCUMENT_VALIDATION_FAILURE = 121
const DUPLICATE_KEY = 11000
const WRONG_TYPE = Object.freeze({ wrongType: true })

const everyCollection = catalogueCollections.map(({ name, validator }) => [
  name,
  validator.$jsonSchema.required
])

// Each required field, other than `_id`, of each collection
const everyRequiredField = everyCollection.flatMap(([name, required]) =>
  required.filter((field) => field !== '_id').map((field) => [name, field])
)

function without(document, field) {
  const { [field]: _removed, ...rest } = document
  return rest
}

describe('#the database validators and unique indexes', () => {
  let testDatabase

  beforeAll(async () => {
    testDatabase = await connectToTestDatabase()
    const locker = new LockManager(testDatabase.db.collection('mongo-locks'))
    await setUpDatabase({
      db: testDatabase.db,
      locker,
      logger: { info: vi.fn(), warn: vi.fn() },
      oneOffChanges: []
    })
  })

  afterEach(async () => {
    await Promise.all(
      catalogueCollections.map(({ name }) =>
        testDatabase.db.collection(name).deleteMany({})
      )
    )
  })

  afterAll(async () => {
    await testDatabase.drop()
  })

  function insert(collectionName, document) {
    return testDatabase.db.collection(collectionName).insertOne(document)
  }

  async function expectRefused(collectionName, document) {
    await expect(insert(collectionName, document)).rejects.toMatchObject({
      code: DOCUMENT_VALIDATION_FAILURE
    })
  }

  function dataAssetWith(changes) {
    return { ...validDocument('dataAssets'), ...changes }
  }

  describe('every collection', () => {
    test.each(everyCollection)('accepts a good %s document', async (name) => {
      await expect(insert(name, validDocument(name))).resolves.toMatchObject({
        acknowledged: true
      })
    })

    test.each(everyRequiredField)(
      'refuses a %s document with no %s',
      async (name, field) => {
        await expectRefused(name, without(validDocument(name), field))
      }
    )

    test.each(everyRequiredField)(
      'refuses a %s document whose %s has the wrong type',
      async (name, field) => {
        await expectRefused(name, {
          ...validDocument(name),
          [field]: WRONG_TYPE
        })
      }
    )

    test.each(everyCollection)(
      'refuses a %s document with a field the data model does not have',
      async (name) => {
        await expectRefused(name, {
          ...validDocument(name),
          unexpectedField: 'not in the data model'
        })
      }
    )

    test.each(everyCollection)(
      'refuses a %s document whose internal ID is text rather than a UUID',
      async (name) => {
        await expectRefused(name, {
          ...validDocument(name),
          _id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
        })
      }
    )
  })

  describe('data assets', () => {
    test.each(['DA01111', 'DA1111I', 'da11111', 'DA111111'])(
      'refuses the identifier %s',
      async (identifier) => {
        await expectRefused('dataAssets', dataAssetWith({ identifier }))
      }
    )

    test('accepts a title of 200 characters and refuses one of 201', async () => {
      await expect(
        insert('dataAssets', dataAssetWith({ titleName: 'T'.repeat(200) }))
      ).resolves.toBeTruthy()
      await expectRefused(
        'dataAssets',
        dataAssetWith({ titleName: 'U'.repeat(201), identifier: 'DA11112' })
      )
    })

    test('refuses a description of more than 2,000 characters', async () => {
      await expectRefused(
        'dataAssets',
        dataAssetWith({ description: 'D'.repeat(2001) })
      )
    })

    test.each(['draft', 'DRAFT STATE', `${'A'.repeat(51)}`])(
      'refuses %j as a code',
      async (publicationStateCode) => {
        await expectRefused(
          'dataAssets',
          dataAssetWith({ publicationStateCode })
        )
      }
    )

    test('refuses an update frequency that is not in the code list', async () => {
      await expectRefused(
        'dataAssets',
        dataAssetWith({ updateFrequencyCode: 'HOURLY' })
      )
    })

    test.each([
      ['0 months', 0],
      ['121 months', 121],
      ['a fraction of a month', new Double(12.5)]
    ])('refuses a review frequency of %s', async (_description, months) => {
      await expectRefused(
        'dataAssets',
        dataAssetWith({ reviewFrequencyMonthQuantity: months })
      )
    })

    test('refuses a business date held as text', async () => {
      await expectRefused(
        'dataAssets',
        dataAssetWith({ creationDate: '2026-01-05' })
      )
    })

    test('refuses revision 0', async () => {
      await expectRefused(
        'dataAssets',
        dataAssetWith({ systemRevisionNumber: 0 })
      )
    })

    test('refuses the same keyword twice, and more than 30 keywords', async () => {
      const keywordId = newId()

      await expectRefused(
        'dataAssets',
        dataAssetWith({ keywordIds: [keywordId, keywordId] })
      )
      await expectRefused(
        'dataAssets',
        dataAssetWith({ keywordIds: Array.from({ length: 31 }, newId) })
      )
    })

    test('refuses the same category or jurisdiction twice', async () => {
      await expectRefused(
        'dataAssets',
        dataAssetWith({ categoryCodes: ['BOVINE', 'BOVINE'] })
      )
      await expectRefused(
        'dataAssets',
        dataAssetWith({ jurisdictionCodes: ['GB-ENG', 'GB-ENG'] })
      )
    })

    test.each([
      ['distributions', 51],
      ['governanceAssignments', 201],
      ['custodians', 51],
      ['relationships', 101]
    ])('refuses more than the most %s', async (list, count) => {
      const [item] = validDocument('dataAssets')[list]

      await expectRefused(
        'dataAssets',
        dataAssetWith({
          [list]: Array.from({ length: count }, () => ({
            ...item,
            _id: newId()
          }))
        })
      )
    })

    test.each([
      ['distributions', 'name'],
      ['governanceAssignments', 'personId'],
      ['custodians', 'organisationId'],
      ['relationships', 'targetResourceIdentifier']
    ])(
      'refuses an item in %s with no %s, or with a field the data model does not have',
      async (list, field) => {
        const [item] = validDocument('dataAssets')[list]

        await expectRefused(
          'dataAssets',
          dataAssetWith({ [list]: [without(item, field)] })
        )
        await expectRefused(
          'dataAssets',
          dataAssetWith({ [list]: [{ ...item, unexpectedField: true }] })
        )
      }
    )

    test('refuses a relationship type that is not in the code list', async () => {
      const [relationship] = validDocument('dataAssets').relationships

      await expectRefused(
        'dataAssets',
        dataAssetWith({
          relationships: [{ ...relationship, relationshipTypeCode: 'OWNS' }]
        })
      )
    })

    test('accepts a file size over 2 GB as a long, and refuses a negative size', async () => {
      const [distribution] = validDocument('dataAssets').distributions

      await expect(
        insert(
          'dataAssets',
          dataAssetWith({
            distributions: [
              {
                ...distribution,
                byteSizeQuantity: Long.fromString('3000000000')
              }
            ]
          })
        )
      ).resolves.toBeTruthy()
      await expectRefused(
        'dataAssets',
        dataAssetWith({
          identifier: 'DA11112',
          titleName: 'Another example',
          distributions: [{ ...distribution, byteSizeQuantity: -1 }]
        })
      )
    })

    test('refuses an address of more than 2,048 characters', async () => {
      const [distribution] = validDocument('dataAssets').distributions

      await expectRefused(
        'dataAssets',
        dataAssetWith({
          distributions: [
            {
              ...distribution,
              accessReference: `https://example.gov.uk/${'a'.repeat(2048)}`
            }
          ]
        })
      )
    })
  })

  describe('who saved a record', () => {
    test.each([
      ['a name', 'Example Person'],
      [
        'an Entra Object ID in capitals',
        'AAAAAAAA-1111-4111-8111-111111111111'
      ],
      ['an email address', 'person@example.gov.uk']
    ])('refuses %s as who created a record', async (_description, userId) => {
      await expectRefused('keywords', {
        ...validDocument('keywords'),
        systemCreatedByUserId: userId
      })
    })

    test('accepts the system as who created a seeded value', async () => {
      await expect(
        insert('domains', {
          ...validDocument('domains'),
          systemCreatedByUserId: 'system'
        })
      ).resolves.toBeTruthy()
    })
  })

  describe('other collections', () => {
    test('refuses a person’s Entra Object ID in capitals', async () => {
      await expectRefused('people', {
        ...validDocument('people'),
        entraObjectId: 'CCCCCCCC-3333-4333-8333-333333333333'
      })
    })

    test('never stores a person’s name or email address', async () => {
      await expectRefused('people', {
        ...validDocument('people'),
        name: 'Example Person'
      })
      await expectRefused('people', {
        ...validDocument('people'),
        emailAddressReference: 'person@example.gov.uk'
      })
    })

    test.each(['en', 'cy', 'gd', 'ga'])(
      'accepts a keyword in the language %s',
      async (languageCode) => {
        await expect(
          insert('keywords', { ...validDocument('keywords'), languageCode })
        ).resolves.toBeTruthy()
        await testDatabase.db.collection('keywords').deleteMany({})
      }
    )

    test('refuses a keyword in a language the catalogue does not record', async () => {
      await expectRefused('keywords', {
        ...validDocument('keywords'),
        languageCode: 'fr'
      })
    })

    test('refuses a security classification that is not in the code list', async () => {
      await expectRefused('informationAssets', {
        ...validDocument('informationAssets'),
        securityClassificationCode: 'RESTRICTED'
      })
    })

    test('refuses a description on a licence, which has a version and address instead', async () => {
      await expectRefused('licences', {
        ...validDocument('licences'),
        description: 'Licences have no description'
      })
    })

    test('accepts a distribution format with no media type, as Avro and Hard Copy have', async () => {
      const { mediaType: _none, ...format } = validDocument(
        'distributionFormats'
      )

      await expect(insert('distributionFormats', format)).resolves.toBeTruthy()
    })

    test('refuses a media type on a reference list that does not have one', async () => {
      await expectRefused('domains', {
        ...validDocument('domains'),
        mediaType: 'text/csv'
      })
    })

    test('accepts a change history entry made by the service itself, as SYSTEM', async () => {
      await expect(
        insert('dataAssetChanges', {
          ...validDocument('dataAssetChanges'),
          madeByRoleCode: 'SYSTEM',
          systemCreatedByUserId: 'system'
        })
      ).resolves.toMatchObject({ acknowledged: true })
    })

    test('refuses a change history entry made in a role the catalogue does not have', async () => {
      await expectRefused('dataAssetChanges', {
        ...validDocument('dataAssetChanges'),
        madeByRoleCode: 'DATA_OWNER'
      })
    })

    test('refuses a changed member with no name, or with a field the data model does not have', async () => {
      await expectRefused('dataAssetChanges', {
        ...validDocument('dataAssetChanges'),
        attributeChanges: [{ previousValue: 'ANIMAL' }]
      })
      await expectRefused('dataAssetChanges', {
        ...validDocument('dataAssetChanges'),
        attributeChanges: [{ attributeName: 'domain', personName: 'Example' }]
      })
    })

    test('refuses a list item change of a kind the catalogue does not have', async () => {
      await expectRefused('dataAssetChanges', {
        ...validDocument('dataAssetChanges'),
        itemChanges: [{ memberName: 'keywords', changeKindCode: 'MOVED' }]
      })
    })

    test('accepts a list item change held by what identifies it in each list', async () => {
      const day = new Date('2026-11-01T00:00:00.000Z')

      await expect(
        insert('dataAssetChanges', {
          ...validDocument('dataAssetChanges'),
          itemChanges: [
            {
              memberName: 'categories',
              changeKindCode: 'ADDED',
              code: 'BOVINE'
            },
            {
              memberName: 'keywords',
              changeKindCode: 'REMOVED',
              itemId: newId(),
              itemName: 'cattle'
            },
            {
              memberName: 'governanceAssignments',
              changeKindCode: 'WITHDRAWN',
              itemId: newId(),
              personId: newId(),
              governanceRoleCode: 'DATA_STEWARD',
              effectiveFromDate: day,
              effectiveToDate: day
            },
            {
              memberName: 'custodians',
              changeKindCode: 'ADDED',
              itemId: newId(),
              organisationId: newId(),
              effectiveFromDate: day
            },
            {
              memberName: 'distributions',
              changeKindCode: 'CHANGED',
              itemId: newId(),
              itemName: 'Example movements API',
              attributeChanges: [
                {
                  attributeName: 'licence',
                  previousValue: null,
                  newValue: 'OGL'
                }
              ]
            },
            {
              memberName: 'dataAssetRelationships',
              changeKindCode: 'ADDED',
              itemId: newId(),
              targetResourceIdentifier: 'DA11112',
              relationshipTypeCode: 'DERIVED_FROM'
            }
          ]
        })
      ).resolves.toBeTruthy()
    })

    test('refuses a list item change with a field the data model does not have, such as a person’s name', async () => {
      await expectRefused('dataAssetChanges', {
        ...validDocument('dataAssetChanges'),
        itemChanges: [
          {
            memberName: 'governanceAssignments',
            changeKindCode: 'ADDED',
            personId: newId(),
            personName: 'Example Person'
          }
        ]
      })
    })

    test('refuses an identifier sequence before -1', async () => {
      await expectRefused('identifierSequences', {
        ...validDocument('identifierSequences'),
        lastIssuedNumber: -2
      })
    })
  })

  describe('data services', () => {
    test('LDATSPR-69: accepts one with no endpoint, and refuses an endpoint that is not text', async () => {
      const { endpointReference: _omitted, ...withoutEndpoint } =
        validDocument('dataServices')

      await expect(
        insert('dataServices', withoutEndpoint)
      ).resolves.toBeTruthy()
      await expectRefused('dataServices', {
        ...validDocument('dataServices'),
        titleName: 'Another service',
        endpointReference: WRONG_TYPE
      })
    })
  })

  describe('unique indexes', () => {
    // A second good document that differs from the first in every unique
    // field other than the one under test
    function anotherDocument(collectionName, changes) {
      const document = validDocument(collectionName)
      const otherUniqueFields = {
        dataAssets: { identifier: 'DA11112', titleName: 'Another title' },
        people: { entraObjectId: 'dddddddd-4444-4444-8444-444444444444' },
        domains: { code: 'ANOTHER_VALUE', name: 'Another value' },
        licences: { code: 'ANOTHER_VALUE', name: 'Another value' },
        identifierSequences: { name: 'anotherSequence' }
      }

      return { ...document, ...otherUniqueFields[collectionName], ...changes }
    }

    test.each([
      ['dataAssets', 'titleName', 'Example Cattle Movements'],
      ['organisations', 'name', 'EXAMPLE AGENCY'],
      ['deliveryGroups', 'name', 'Example Delivery Group'],
      ['dataServices', 'titleName', 'EXAMPLE MOVEMENTS SERVICE'],
      ['informationAssets', 'name', 'Example Information Asset'],
      ['keywords', 'name', 'Gwartheg'],
      ['domains', 'name', 'EXAMPLE VALUE'],
      ['licences', 'name', 'example VALUE']
    ])(
      'refuses a second %s document whose %s differs only in case',
      async (collectionName, field, sameIgnoringCase) => {
        await insert(collectionName, validDocument(collectionName))

        await expect(
          insert(
            collectionName,
            anotherDocument(collectionName, { [field]: sameIgnoringCase })
          )
        ).rejects.toMatchObject({ code: DUPLICATE_KEY })
      }
    )

    test('keeps accents different, so "Café" and "Cafe" are different keywords', async () => {
      await insert('keywords', { ...validDocument('keywords'), name: 'Cafe' })

      await expect(
        insert('keywords', { ...validDocument('keywords'), name: 'Café' })
      ).resolves.toBeTruthy()
    })

    test.each([
      ['dataAssets', 'identifier'],
      ['people', 'entraObjectId'],
      ['identifierSequences', 'name']
    ])(
      'refuses a second %s document with the same %s',
      async (collectionName, field) => {
        const first = validDocument(collectionName)
        await insert(collectionName, first)

        await expect(
          insert(
            collectionName,
            anotherDocument(collectionName, { [field]: first[field] })
          )
        ).rejects.toMatchObject({ code: DUPLICATE_KEY })
      }
    )

    test('refuses a second reference value with the same code', async () => {
      await insert('categories', validDocument('categories'))

      await expect(
        insert('categories', {
          ...validDocument('categories'),
          name: 'A different name'
        })
      ).rejects.toMatchObject({ code: DUPLICATE_KEY })
    })

    test('serves a list of visible data assets sorted by title from the index, with no sort in memory', async () => {
      const explained = await testDatabase.db
        .collection('dataAssets')
        .find(
          { publicationStateCode: 'PUBLISHED' },
          sortedByTitleOptions('titleName')
        )
        .explain('queryPlanner')

      const plan = JSON.stringify(explained.queryPlanner.winningPlan)
      expect(plan).toContain('idx_dataAssets_publicationStateCode_titleName')
      expect(plan).not.toContain('"stage":"SORT"')
    })
  })
})
