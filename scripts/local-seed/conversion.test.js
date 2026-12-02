import { UUID } from 'mongodb'

import { searchWordsOf } from '#/domain/search-words.js'
import { idToText } from '#/repositories/ids.js'

import {
  SeedDataError,
  convertSeedRecords,
  toStoredDataAsset
} from './conversion.js'
import { readSeedRecords } from './seed-records.js'

const NOW = new Date('2026-12-02T08:00:00.000Z')
const day = (text) => new Date(`${text}T00:00:00.000Z`)

describe('#local seed conversion (data model, section 8)', () => {
  let records
  let catalogue
  let stored

  beforeAll(async () => {
    records = await readSeedRecords()
    catalogue = convertSeedRecords(records, { now: NOW })
    stored = catalogue.dataAssets.map(toStoredDataAsset)
  })

  function idOf(collection, field, value) {
    return catalogue[collection].find((record) => record[field] === value)._id
  }

  function storedAsset(identifier) {
    return stored.find((dataAsset) => dataAsset.identifier === identifier)
  }

  function recordOf(identifier) {
    return records.dataAssets.find((record) => record.identifier === identifier)
  }

  test('Every document and every embedded item gets a new UUID', () => {
    const ids = [
      ...Object.entries(catalogue)
        .filter(([collection]) => collection !== 'dataAssets')
        .flatMap(([, documents]) => documents.map(({ _id }) => _id)),
      ...stored.flatMap((dataAsset) => [
        dataAsset._id,
        ...[
          'relationships',
          'governanceAssignments',
          'custodians',
          'distributions'
        ].flatMap((list) => (dataAsset[list] ?? []).map(({ _id }) => _id))
      ])
    ]

    expect(ids.every((id) => id instanceof UUID)).toBe(true)
    expect(new Set(ids.map(idToText)).size).toBe(ids.length)
  })

  test('Each conversion gives new internal IDs', () => {
    const again = convertSeedRecords(records, { now: NOW })

    expect(idToText(again.organisations[0]._id)).not.toBe(
      idToText(catalogue.organisations[0]._id)
    )
  })

  test("Organisation names become the organisation's _id, for parents too", () => {
    const department = idOf('organisations', 'name', 'Example Department')
    const agency = catalogue.organisations.find(
      ({ name }) => name === 'Example Animal Health Agency'
    )

    expect(agency.parentOrganisationId).toEqual(department)
    expect(agency).not.toHaveProperty('parentOrganisationName')
    expect(
      catalogue.organisations.find(({ name }) => name === 'Example Welsh Body')
    ).not.toHaveProperty('parentOrganisationId')
  })

  test("A data asset's, person's and delivery group's organisation is linked by _id", () => {
    const agency = idOf('organisations', 'name', 'Example Animal Health Agency')
    const digital = idOf('organisations', 'name', 'Example Digital Services')

    expect(storedAsset('DA11111').organisationId).toEqual(agency)
    expect(catalogue.people[0].organisationId).toEqual(agency)
    expect(catalogue.deliveryGroups[0].organisationId).toEqual(digital)
    for (const document of [
      storedAsset('DA11111'),
      catalogue.people[0],
      catalogue.deliveryGroups[0]
    ]) {
      expect(document).not.toHaveProperty('organisationName')
    }
  })

  test('Delivery group, information asset and data service names become their _id', () => {
    const dataAsset = storedAsset('DA11111')

    expect(dataAsset.deliveryGroupId).toEqual(
      idOf('deliveryGroups', 'name', 'Animal and Plant Delivery Group')
    )
    expect(dataAsset.informationAssetId).toEqual(
      idOf('informationAssets', 'name', 'Livestock Traceability Records')
    )
    expect(dataAsset.distributions[0].dataServiceId).toEqual(
      idOf('dataServices', 'titleName', 'Livestock Movements API')
    )
    expect(dataAsset.distributions[1]).not.toHaveProperty('dataServiceId')
    for (const field of ['deliveryGroupName', 'informationAssetName']) {
      expect(dataAsset).not.toHaveProperty(field)
    }
    expect(dataAsset.distributions[0]).not.toHaveProperty(
      'dataServiceTitleName'
    )
  })

  test('Keyword names become the keywords’ _id, in order', () => {
    const dataAsset = storedAsset('DA11111')

    expect(dataAsset.keywordIds).toEqual(
      recordOf('DA11111').keywordNames.map((name) =>
        idOf('keywords', 'name', name)
      )
    )
    expect(dataAsset).not.toHaveProperty('keywordNames')
  })

  test("The creator, last reviewer and approver's Entra Object IDs become the person's _id", () => {
    const record = recordOf('DA11111')
    const dataAsset = storedAsset('DA11111')
    const personId = (entraObjectId) =>
      idOf('people', 'entraObjectId', entraObjectId)

    expect(dataAsset.creatorPersonId).toEqual(personId(record.creatorReference))
    expect(dataAsset.lastReviewedByPersonId).toEqual(
      personId(record.lastReviewedByName)
    )
    expect(dataAsset.approvedByPersonId).toEqual(
      personId(record.approvedByName)
    )
    for (const field of [
      'creatorReference',
      'lastReviewedByName',
      'approvedByName'
    ]) {
      expect(dataAsset).not.toHaveProperty(field)
    }
  })

  test("Each governance assignment's person becomes the person's _id", () => {
    const record = recordOf('DA11111')

    expect(storedAsset('DA11111').governanceAssignments).toEqual(
      record.governanceAssignments.map((assignment) => ({
        _id: expect.any(UUID),
        personId: idOf(
          'people',
          'entraObjectId',
          assignment.personEntraObjectId
        ),
        governanceRoleCode: assignment.governanceRoleCode,
        effectiveFromDate: day(assignment.effectiveFromDate)
      }))
    )
  })

  test("A custodian's organisation, and an ended period's dates, are stored", () => {
    const custodian = storedAsset('DA11111').custodians[0]
    const ended = storedAsset('DA11117').governanceAssignments.find(
      ({ effectiveToDate }) => effectiveToDate
    )

    expect(custodian).toEqual({
      _id: expect.any(UUID),
      organisationId: idOf('organisations', 'name', 'Example Digital Services'),
      effectiveFromDate: day('2024-04-01')
    })
    expect(ended.effectiveToDate).toEqual(day('2026-03-31'))
  })

  test('People keep only their Entra Object ID and organisation', () => {
    expect(Object.keys(catalogue.people[0]).sort()).toEqual(
      [
        '_id',
        'entraObjectId',
        'organisationId',
        'systemCreatedByUserId',
        'systemCreatedDateTime',
        'systemRevisionNumber',
        'systemUpdatedByUserId',
        'systemUpdatedDateTime'
      ].sort()
    )
  })

  test('Business dates become BSON dates at midnight UTC', () => {
    const dataAsset = storedAsset('DA11114')

    expect(dataAsset.creationDate).toEqual(day('2019-01-07'))
    expect(dataAsset.validToDate).toEqual(day('2027-03-31'))
    expect(dataAsset.metadataDate).toEqual(day('2026-09-10'))
  })

  test('System attributes keep the made-up user IDs, with dates as dates and revision 1', () => {
    const record = records.organisations[0]

    expect(catalogue.organisations[0]).toMatchObject({
      systemCreatedDateTime: new Date(record.systemCreatedDateTime),
      systemCreatedByUserId: record.systemCreatedByUserId,
      systemUpdatedDateTime: new Date(record.systemUpdatedDateTime),
      systemUpdatedByUserId: record.systemUpdatedByUserId,
      systemRevisionNumber: 1
    })
    expect(storedAsset('DA11111')).toMatchObject({
      systemCreatedDateTime: new Date('2026-09-10T09:00:00Z'),
      systemUpdatedDateTime: new Date('2026-10-28T16:30:00Z'),
      systemRevisionNumber: 1
    })
  })

  test("Keywords are created by system when the seed runs, as they're never changed", () => {
    expect(catalogue.keywords[0]).toEqual({
      _id: expect.any(UUID),
      name: 'Address',
      languageCode: 'en',
      systemCreatedDateTime: NOW,
      systemCreatedByUserId: 'system'
    })
  })

  test("A data asset's search words are made as the service makes them", () => {
    const record = recordOf('DA11111')

    expect(storedAsset('DA11111')).toMatchObject(
      searchWordsOf({
        titleName: record.titleName,
        description: record.description,
        keywordNames: record.keywordNames
      })
    )
    expect(storedAsset('DA11111').systemSearchKeywordWords).toEqual([
      'cattle',
      'gwartheg',
      'holding',
      'movement'
    ])
  })

  test('A draft keeps only what it has, with no keywords to search by', () => {
    const draft = storedAsset('DA11112')

    expect(draft.publicationStateCode).toBe('DRAFT')
    expect(draft.systemSearchKeywordWords).toEqual([])
    for (const field of ['distributions', 'custodians', 'keywordIds']) {
      expect(draft).not.toHaveProperty(field)
    }
  })

  test('Identifiers, codes and other values are kept', () => {
    const dataAsset = storedAsset('DA11111')
    const record = recordOf('DA11111')

    expect(dataAsset).toMatchObject({
      identifier: 'DA11111',
      titleName: record.titleName,
      publicationStateCode: 'PUBLISHED',
      categoryCodes: record.categoryCodes,
      jurisdictionCodes: record.jurisdictionCodes,
      reviewFrequencyMonthQuantity: 12
    })
    expect(dataAsset.relationships[1]).toEqual({
      _id: expect.any(UUID),
      ...record.relationships[1]
    })
    expect(storedAsset('DA11113').distributions[0].byteSizeQuantity).toBe(
      2_500_000
    )
  })

  describe('A link to a record the seed data does not have', () => {
    test.each([
      [
        "a data asset's organisation",
        (changed) => {
          changed.dataAssets[0].organisationName = 'Example Unknown Body'
        },
        'The data asset DA11111 links to an organisation'
      ],
      [
        "an organisation's parent",
        (changed) => {
          changed.organisations[1].parentOrganisationName = 'Example Unknown'
        },
        'The organisation Example Animal Health Agency links to a parent organisation'
      ],
      [
        "a person's organisation",
        (changed) => {
          changed.people[0].organisationName = 'Example Unknown'
        },
        'A person links to an organisation'
      ],
      [
        'a keyword',
        (changed) => {
          changed.dataAssets[0].keywordNames = ['Unknown']
        },
        'The data asset DA11111 links to a keyword'
      ],
      [
        "an assignment's person",
        (changed) => {
          changed.dataAssets[0].governanceAssignments[0].personEntraObjectId =
            '00000000-0000-4000-8000-000000000099'
        },
        'The data asset DA11111 links to a person'
      ],
      [
        "a distribution's data service",
        (changed) => {
          changed.dataAssets[0].distributions[0].dataServiceTitleName =
            'Unknown API'
        },
        'The data asset DA11111 links to a data service'
      ]
    ])('%s stops the conversion', (_name, change, message) => {
      const changed = structuredClone(records)
      change(changed)

      expect(() => convertSeedRecords(changed, { now: NOW })).toThrow(
        new SeedDataError(`${message} the seed data doesn't have`)
      )
    })

    test('The error says what it is', () => {
      expect(new SeedDataError('Example').name).toBe('SeedDataError')
    })
  })
})
