import { readSeedRecords, recordProblems } from './seed-records.js'

const FAKE_ENTRA_OBJECT_ID = /^00000000-0000-4000-8000-0000000000\d{2}$/

describe('#local seed records', () => {
  let records

  beforeAll(async () => {
    records = await readSeedRecords()
  })

  function withChange(collection, index, change) {
    const changed = structuredClone(records)
    changed[collection][index] = { ...changed[collection][index], ...change }
    return changed
  }

  test("The seed holds the prototype's made-up records", () => {
    expect(
      Object.fromEntries(
        Object.entries(records).map(([collection, list]) => [
          collection,
          list.length
        ])
      )
    ).toEqual({
      organisations: 8,
      people: 7,
      deliveryGroups: 2,
      dataServices: 2,
      informationAssets: 2,
      keywords: 19,
      dataAssets: 14
    })
  })

  test('Every record passes the API field rules', () => {
    expect(recordProblems(records)).toEqual([])
  })

  describe('No real organisations or personal data', () => {
    test('Every organisation has a made-up name and an example address', () => {
      for (const organisation of records.organisations) {
        expect(organisation.name).toMatch(/^Example /)
        if (organisation.websiteReference) {
          expect(new URL(organisation.websiteReference).hostname).toMatch(
            /\.example\.org$/
          )
        }
      }
    })

    test('People have only an obviously fake Entra Object ID and an organisation', () => {
      for (const person of records.people) {
        expect(person.entraObjectId).toMatch(FAKE_ENTRA_OBJECT_ID)
        expect(person).not.toHaveProperty('name')
        expect(person).not.toHaveProperty('emailAddressReference')
      }
    })

    test('Data assets name people only by their fake Entra Object IDs', () => {
      for (const dataAsset of records.dataAssets) {
        for (const field of [
          'creatorReference',
          'lastReviewedByName',
          'approvedByName'
        ]) {
          if (dataAsset[field]) {
            expect(dataAsset[field]).toMatch(FAKE_ENTRA_OBJECT_ID)
          }
        }
        for (const assignment of dataAsset.governanceAssignments ?? []) {
          expect(Object.keys(assignment)).not.toContain('personName')
          expect(assignment.personEntraObjectId).toMatch(FAKE_ENTRA_OBJECT_ID)
        }
      }
    })

    test('No record holds an email address, or a web address outside example.org', () => {
      const text = JSON.stringify(records)

      expect(text).not.toMatch(/@/)
      for (const [address] of text.matchAll(/[a-z]+:\/\/[^"]+/g)) {
        expect(new URL(address).hostname).toMatch(/(?:^|\.)example\.org$/)
      }
    })
  })

  describe('Records that break the field rules are reported', () => {
    test.each([
      [
        'a field the seed does not know',
        'organisations',
        { emailAddressReference: 'someone@example.com' }
      ],
      ['a name with spaces round it', 'organisations', { name: ' Example ' }],
      ['a missing required field', 'organisations', { name: undefined }],
      ['a code in lower case', 'organisations', { organisationTypeCode: 'x' }],
      ['an Entra Object ID in capitals', 'people', { entraObjectId: 'ABC' }],
      [
        'a web address that runs a script',
        'dataServices',
        { endpointReference: 'javascript:alert(1)' }
      ],
      [
        'a language the catalogue does not know',
        'keywords',
        { languageCode: 'fr' }
      ],
      ['a date that is not real', 'dataAssets', { creationDate: '2026-02-30' }],
      [
        'a date and time without a time zone',
        'dataAssets',
        { systemCreatedDateTime: '2026-09-10T09:00:00' }
      ],
      [
        'a review frequency too high',
        'dataAssets',
        { reviewFrequencyMonthQuantity: 121 }
      ],
      [
        'a keyword named twice',
        'dataAssets',
        { keywordNames: ['Cattle', 'Cattle'] }
      ],
      [
        'a hidden character',
        'dataAssets',
        { titleName: 'Animal\u200BMovement' }
      ]
    ])('%s', (_name, collection, change) => {
      expect(recordProblems(withChange(collection, 0, change))).toEqual([
        expect.stringMatching(new RegExp(`^${collection}: `))
      ])
    })

    test('A missing file is reported', () => {
      const changed = structuredClone(records)
      delete changed.keywords

      expect(recordProblems(changed)).toEqual(['keywords: "value" is required'])
    })
  })
})
