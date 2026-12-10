import {
  MAX_CODE_LENGTH,
  MAX_NAME_LENGTH,
  MAX_TEXT_LENGTH
} from '#/common/constants/limits.js'
import { CODE_PATTERN } from '#/common/constants/patterns.js'
import { referenceCollectionNames } from '#/database/collection-names.js'
import { referenceValues } from '#/reference-data/reference-values.js'

const allowedFields = {
  categories: ['code', 'name', 'description', 'vocabularyReference'],
  jurisdictions: ['code', 'name', 'description', 'reference'],
  distributionFormats: ['code', 'name', 'description', 'mediaType'],
  licences: ['code', 'name', 'versionNumber', 'reference']
}
const commonFields = ['code', 'name', 'description']

const everyList = Object.entries(referenceValues)

function valueIn(collectionName, code) {
  return referenceValues[collectionName].find((value) => value.code === code)
}

describe('#referenceValues, the starting reference lists from the stories', () => {
  test('seeds each of the 13 reference collections, and nothing else', () => {
    expect(Object.keys(referenceValues).sort()).toEqual(
      [...referenceCollectionNames].sort()
    )
  })

  test.each([
    ['organisationTypes', 4],
    ['dataAssetTypes', 4],
    ['domains', 11],
    ['dataAssetLifecycleStates', 4],
    ['publicationStates', 4],
    ['categories', 15],
    ['jurisdictions', 6],
    ['dataAssetGovernanceRoles', 2],
    ['distributionTypes', 5],
    ['accessMethods', 5],
    ['distributionFormats', 7],
    ['authenticationMethods', 5],
    ['licences', 5]
  ])('starts %s with the %i values its story gives', (name, count) => {
    expect(referenceValues[name]).toHaveLength(count)
  })

  test.each(everyList)(
    'gives every %s value a code in capitals, digits, _ and -, of at most 50 characters',
    (_name, values) => {
      for (const { code } of values) {
        expect(code).toMatch(CODE_PATTERN)
        expect(code.length).toBeLessThanOrEqual(MAX_CODE_LENGTH)
      }
    }
  )

  test.each(everyList)(
    'never repeats a code or a name ignoring case in %s',
    (_name, values) => {
      const codes = values.map(({ code }) => code)
      const names = values.map(({ name }) => name.toLocaleLowerCase('en'))

      expect(new Set(codes).size).toBe(values.length)
      expect(new Set(names).size).toBe(values.length)
    }
  )

  test.each(everyList)(
    'keeps every %s name within 200 characters and description within 2,000',
    (_name, values) => {
      for (const { name, description = '' } of values) {
        expect(name.length).toBeLessThanOrEqual(MAX_NAME_LENGTH)
        expect(description.length).toBeLessThanOrEqual(MAX_TEXT_LENGTH)
      }
    }
  )

  test.each(everyList)(
    'only holds the fields the data model gives %s',
    (name, values) => {
      const fields = allowedFields[name] ?? commonFields

      for (const value of values) {
        expect(fields).toEqual(expect.arrayContaining(Object.keys(value)))
      }
    }
  )

  test('seeds AVRO and HARD_COPY with no media type, as S21 gives them as "TBC" and "None"', () => {
    expect(valueIn('distributionFormats', 'AVRO')).toEqual({
      code: 'AVRO',
      name: 'Avro'
    })
    expect(valueIn('distributionFormats', 'HARD_COPY')).toEqual({
      code: 'HARD_COPY',
      name: 'Hard Copy'
    })
  })

  test('gives every other distribution format its proposed media type', () => {
    const withMediaType = referenceValues.distributionFormats.filter(
      ({ mediaType }) => mediaType !== undefined
    )

    expect(
      withMediaType.map(({ code, mediaType }) => [code, mediaType])
    ).toEqual([
      ['JSON', 'application/json'],
      ['JSON_CLOUDEVENTS', 'application/cloudevents+json'],
      ['CSV', 'text/csv'],
      ['XML', 'application/xml'],
      ['PARQUET', 'application/vnd.apache.parquet']
    ])
  })

  test('records the Open Government Licence at version 3.0 with its address, and no licence has a description', () => {
    expect(valueIn('licences', 'OGL')).toEqual({
      code: 'OGL',
      name: 'Open Government Licence',
      versionNumber: '3.0',
      reference:
        'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/'
    })
    expect(
      referenceValues.licences.every(
        (licence) => licence.description === undefined
      )
    ).toBe(true)
  })

  test("lists the categories the data architect's workbook gives, in its order (LDATSPR-69)", () => {
    expect(
      referenceValues.categories.map(({ code, name }) => [code, name])
    ).toEqual([
      ['ANIMAL_IDENTIFICATION', 'Animal Identification'],
      ['MOVEMENT', 'Animal Movement'],
      ['HEALTH', 'Animal Health'],
      ['HOLDINGS', 'Holdings'],
      ['KEEPERS', 'Keepers'],
      ['BREEDS', 'Breeds'],
      ['SPECIES', 'Species'],
      ['OVINE', 'Ovine'],
      ['PORCINE', 'Porcine'],
      ['CAPRINE', 'Caprine'],
      ['CERVINE', 'Cervine'],
      ['REGISTRATION', 'Animal Registration'],
      ['DEATH', 'Animal Death'],
      ['DISEASE', 'Disease'],
      ['BOVINE', 'Bovine']
    ])
  })

  test('uses ISO 3166-2:GB codes for jurisdictions', () => {
    expect(referenceValues.jurisdictions.map(({ code }) => code)).toEqual([
      'GB-ENG',
      'GB-WLS',
      'GB-SCT',
      'GB-NIR',
      'GB-GBN',
      'GB-UKM'
    ])
  })

  test('has the Draft publication state that every new data asset starts in', () => {
    expect(valueIn('publicationStates', 'DRAFT')).toEqual({
      code: 'DRAFT',
      name: 'Draft',
      description: 'Being prepared; not visible to catalogue users'
    })
  })

  test('gives the Data Owner and Data Steward governance roles', () => {
    expect(referenceValues.dataAssetGovernanceRoles).toEqual([
      { code: 'DATA_OWNER', name: 'Data Owner' },
      { code: 'DATA_STEWARD', name: 'Data Steward' }
    ])
  })

  test('cannot be changed while the service runs', () => {
    expect(Object.isFrozen(referenceValues)).toBe(true)
    expect(Object.isFrozen(referenceValues.domains)).toBe(true)
    expect(Object.isFrozen(referenceValues.domains[0])).toBe(true)
  })
})
