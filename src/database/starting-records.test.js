import { collectionNames } from '#/database/collection-names.js'
import { startingRecords } from '#/database/starting-records.js'
import {
  securityClassifications,
  updateFrequencies
} from '#/reference-data/code-lists.js'
import { codesOf } from '#/reference-data/frozen-list.js'
import { keywordLanguageCodes } from '#/reference-data/internal-codes.js'
import { referenceValues } from '#/reference-data/reference-values.js'

function seededCodes(collectionName) {
  return codesOf(referenceValues[collectionName])
}

function namesIgnoringCase(records, field) {
  return records.map((record) => record[field].toLocaleLowerCase('en'))
}

const [dataAsset] = startingRecords.dataAssets
const organisationNames = startingRecords.organisations.map(({ name }) => name)

describe('#the starting records from the data architect (LDATSPR-68)', () => {
  test('holds the records the workbook gives', () => {
    expect(startingRecords.organisations).toHaveLength(3)
    expect(startingRecords.deliveryGroups).toHaveLength(1)
    expect(startingRecords.dataServices).toHaveLength(1)
    expect(startingRecords.informationAssets).toHaveLength(2)
    expect(startingRecords.keywords).toHaveLength(21)
    expect(startingRecords.dataAssets).toHaveLength(1)
  })

  test('gives the organisations, with their abbreviations, addresses, types and parents', () => {
    expect(startingRecords.organisations).toEqual([
      {
        name: 'Department for Environment, Food and Rural Affairs',
        abbreviatedName: 'Defra',
        websiteReference:
          'https://www.gov.uk/government/organisations/department-for-environment-food-rural-affairs',
        organisationTypeCode: 'GOVERNMENT_DEPARTMENT'
      },
      {
        name: 'Livestock Information Ltd',
        abbreviatedName: 'LI',
        websiteReference: 'https://www.livestockinformation.org.uk',
        organisationTypeCode: 'ARMS_LENGTH_BODY',
        parentName: 'Department for Environment, Food and Rural Affairs'
      },
      {
        name: 'Digital, Data and Technology Services',
        abbreviatedName: 'DDTS',
        organisationTypeCode: 'GOVERNMENT_DEPARTMENT',
        parentName: 'Department for Environment, Food and Rural Affairs'
      }
    ])
  })

  test('has no information asset for the unique identifiers, which the workbook gives no classification or retention period (SQ1)', () => {
    expect(startingRecords.informationAssets.map(({ name }) => name)).toEqual([
      'Livestock Traceability Records',
      'Animal Disease Records'
    ])
  })

  test('gives every keyword in English, except gwartheg in Welsh, with its case kept', () => {
    const welsh = startingRecords.keywords.filter(
      ({ languageCode }) => languageCode === 'cy'
    )

    expect(welsh).toEqual([{ name: 'gwartheg', languageCode: 'cy' }])
    expect(startingRecords.keywords.map(({ name }) => name)).toEqual([
      'Address',
      'Births',
      'Bovine TB',
      'Breed',
      'Cattle',
      'CPH',
      'Deaths',
      'Fallen stock',
      'gwartheg',
      'Holding',
      'Keeper',
      'Movement',
      'Reference data',
      'Registration',
      'Restriction',
      'Species',
      'Statistics',
      'Test results',
      'UPRN',
      'Identifiers',
      'Sheep'
    ])
  })

  test('gives a Draft data asset no governance, information asset, custodian, relationship or dates', () => {
    expect(Object.keys(dataAsset).sort()).toEqual(
      [
        'titleName',
        'description',
        'organisationName',
        'accessRightsDescription',
        'provenanceDescription',
        'spatialCoverageDescription',
        'deliveryGroupName',
        'dataAssetTypeCode',
        'domainCode',
        'lifecycleStateCode',
        'updateFrequencyCode',
        'categoryCodes',
        'keywordNames',
        'jurisdictionCodes',
        'distributions'
      ].sort()
    )
    expect(dataAsset.distributions).toHaveLength(1)
  })

  describe('is consistent', () => {
    test('every organisation type, classification, language and reference code exists in the seeded lists', () => {
      for (const { organisationTypeCode } of startingRecords.organisations) {
        expect(seededCodes(collectionNames.organisationTypes)).toContain(
          organisationTypeCode
        )
      }
      for (const {
        securityClassificationCode
      } of startingRecords.informationAssets) {
        expect(codesOf(securityClassifications)).toContain(
          securityClassificationCode
        )
      }
      for (const { languageCode } of startingRecords.keywords) {
        expect(keywordLanguageCodes).toContain(languageCode)
      }
      expect(seededCodes(collectionNames.dataAssetTypes)).toContain(
        dataAsset.dataAssetTypeCode
      )
      expect(seededCodes(collectionNames.domains)).toContain(
        dataAsset.domainCode
      )
      expect(seededCodes(collectionNames.dataAssetLifecycleStates)).toContain(
        dataAsset.lifecycleStateCode
      )
      expect(codesOf(updateFrequencies)).toContain(
        dataAsset.updateFrequencyCode
      )
      for (const code of dataAsset.categoryCodes) {
        expect(seededCodes(collectionNames.categories)).toContain(code)
      }
      for (const code of dataAsset.jurisdictionCodes) {
        expect(seededCodes(collectionNames.jurisdictions)).toContain(code)
      }
      for (const distribution of dataAsset.distributions) {
        expect(seededCodes(collectionNames.distributionTypes)).toContain(
          distribution.distributionTypeCode
        )
        expect(seededCodes(collectionNames.accessMethods)).toContain(
          distribution.accessMethodCode
        )
        expect(seededCodes(collectionNames.distributionFormats)).toContain(
          distribution.distributionFormatCode
        )
      }
    })

    test('every parent comes before its children, and every link by name finds a record', () => {
      startingRecords.organisations.forEach(({ parentName }, position) => {
        if (parentName !== undefined) {
          expect(organisationNames.indexOf(parentName)).toBeGreaterThanOrEqual(
            0
          )
          expect(organisationNames.indexOf(parentName)).toBeLessThan(position)
        }
      })
      for (const { organisationName } of startingRecords.deliveryGroups) {
        expect(organisationNames).toContain(organisationName)
      }
      expect(organisationNames).toContain(dataAsset.organisationName)
      expect(startingRecords.deliveryGroups.map(({ name }) => name)).toContain(
        dataAsset.deliveryGroupName
      )
      for (const { dataServiceName } of dataAsset.distributions) {
        expect(
          startingRecords.dataServices.map(({ titleName }) => titleName)
        ).toContain(dataServiceName)
      }
      for (const keywordName of dataAsset.keywordNames) {
        expect(startingRecords.keywords.map(({ name }) => name)).toContain(
          keywordName
        )
      }
    })

    test('no kind of record repeats a name, ignoring case', () => {
      for (const [records, field] of [
        [startingRecords.organisations, 'name'],
        [startingRecords.deliveryGroups, 'name'],
        [startingRecords.dataServices, 'titleName'],
        [startingRecords.informationAssets, 'name'],
        [startingRecords.keywords, 'name'],
        [startingRecords.dataAssets, 'titleName']
      ]) {
        const names = namesIgnoringCase(records, field)
        expect(new Set(names).size).toBe(names.length)
      }
    })
  })

  test('cannot be changed while the service runs', () => {
    expect(Object.isFrozen(startingRecords)).toBe(true)
    expect(Object.isFrozen(startingRecords.organisations[0])).toBe(true)
    expect(Object.isFrozen(dataAsset.distributions[0])).toBe(true)
    expect(Object.isFrozen(dataAsset.categoryCodes)).toBe(true)
  })
})
