function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze)
    Object.freeze(value)
  }
  return value
}

const DEFRA = 'Department for Environment, Food and Rural Affairs'
const LIVESTOCK_INFORMATION = 'Livestock Information Ltd'
const DDTS = 'Digital, Data and Technology Services'
const DELIVERY_GROUP = 'Livestock Outcome Delivery Group'
const IDENTIFIER_SERVICE = 'Livestock Unique Identifier Service'
const UNIQUE_IDENTIFIERS = 'Livestock Unique Identifiers'

const WORKBOOK_V0_2_DATE = '2026-12-11'

export const startingRecords = deepFreeze({
  organisations: [
    {
      name: DEFRA,
      abbreviatedName: 'Defra',
      websiteReference:
        'https://www.gov.uk/government/organisations/department-for-environment-food-rural-affairs',
      organisationTypeCode: 'GOVERNMENT_DEPARTMENT'
    },
    {
      name: LIVESTOCK_INFORMATION,
      abbreviatedName: 'LI',
      websiteReference: 'https://www.livestockinformation.org.uk',
      organisationTypeCode: 'ARMS_LENGTH_BODY',
      parentName: DEFRA
    },
    {
      name: DDTS,
      abbreviatedName: 'DDTS',
      organisationTypeCode: 'GOVERNMENT_DEPARTMENT',
      parentName: DEFRA
    }
  ],

  deliveryGroups: [{ name: DELIVERY_GROUP, organisationName: DDTS }],

  dataServices: [
    {
      titleName: IDENTIFIER_SERVICE,
      description:
        'Gives access to the unique identifiers issued by Defra for each herd.'
    }
  ],

  informationAssets: [
    {
      name: UNIQUE_IDENTIFIERS,
      securityClassificationCode: 'OFFICIAL',
      retentionPeriodDescription: '10 years after animal deceased'
    },
    {
      name: 'Livestock Traceability Records',
      securityClassificationCode: 'OFFICIAL',
      retentionPeriodDescription: '7 years after last movement'
    },
    {
      name: 'Animal Disease Records',
      securityClassificationCode: 'OFFICIAL_SENSITIVE',
      retentionPeriodDescription: '10 years after the case is closed'
    }
  ],

  keywords: [
    { name: 'Address', languageCode: 'en' },
    { name: 'Births', languageCode: 'en' },
    { name: 'Bovine TB', languageCode: 'en' },
    { name: 'Breed', languageCode: 'en' },
    { name: 'Cattle', languageCode: 'en' },
    { name: 'CPH', languageCode: 'en' },
    { name: 'Deaths', languageCode: 'en' },
    { name: 'Fallen stock', languageCode: 'en' },
    { name: 'gwartheg', languageCode: 'cy' },
    { name: 'Holding', languageCode: 'en' },
    { name: 'Keeper', languageCode: 'en' },
    { name: 'Movement', languageCode: 'en' },
    { name: 'Reference data', languageCode: 'en' },
    { name: 'Registration', languageCode: 'en' },
    { name: 'Restriction', languageCode: 'en' },
    { name: 'Species', languageCode: 'en' },
    { name: 'Statistics', languageCode: 'en' },
    { name: 'Test results', languageCode: 'en' },
    { name: 'UPRN', languageCode: 'en' },
    { name: 'Identifiers', languageCode: 'en' },
    { name: 'Sheep', languageCode: 'en' }
  ],

  dataAssets: [
    {
      titleName: IDENTIFIER_SERVICE,
      description:
        'The unique identifiers issued by Defra for each animal against a herd mark.',
      organisationName: LIVESTOCK_INFORMATION,
      accessRightsDescription:
        'Available to authorised animal identification device manufacturers',
      provenanceDescription:
        'Herd details seeded from APHA Keeper Registration data, and identification devices ordered by livestock keepers',
      spatialCoverageDescription: 'Great Britain',
      deliveryGroupName: DELIVERY_GROUP,
      dataAssetTypeCode: 'MASTER_DATA',
      domainCode: 'ANIMAL',
      lifecycleStateCode: 'ACTIVE',
      updateFrequencyCode: 'DAILY',
      categoryCodes: ['BOVINE', 'OVINE'],
      keywordNames: ['Identifiers', 'Cattle', 'Sheep'],
      jurisdictionCodes: ['GB-GBN'],
      informationAssetName: UNIQUE_IDENTIFIERS,
      validFromDate: WORKBOOK_V0_2_DATE,
      custodians: [
        { organisationName: DDTS, effectiveFromDate: WORKBOOK_V0_2_DATE }
      ],
      distributions: [
        {
          name: 'Livestock Unique Identifier Service API',
          description:
            'Gives authorised animal identification device manufacturers the unique identifiers issued by Defra for each herd.',
          distributionTypeCode: 'API',
          accessMethodCode: 'REST_API',
          distributionFormatCode: 'JSON',
          dataServiceName: IDENTIFIER_SERVICE
        }
      ]
    }
  ]
})
