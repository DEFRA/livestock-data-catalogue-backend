// The catalogue's starting records, exactly as the data architect's
// workbook of 8 December 2026 gives them, with his answers in workbook v0.2
// of 11 December 2026 (LDATSPR-68; his questions and answers are on
// LDATSPR-69). This is public organisational metadata with no personal
// data, so it may be committed: the one exception to "made-up examples
// only", which still holds for every test.
//
// The one-off change `2026-12-add-starting-records` adds each record on
// start-up only if no record of its kind has the same name, ignoring case,
// and never changes one that exists (src/database/changes/). Records link
// to each other, and to the reference lists, by name and code, so a record
// added by a user is linked to as well as one seeded here. Every code must
// exist in the seeded lists: a test proves it, and the change fails with a
// clear error if one doesn't.
//
// Business dates are given as YYYY-MM-DD text, which the change turns into
// the stored form with the helper the API uses (business-dates.js).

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

// The day the data architect answered LDATSPR-69 (workbook v0.2): the
// sample data asset is valid from it, and its custodian is effective from it
const WORKBOOK_V0_2_DATE = '2026-12-11'

export const startingRecords = deepFreeze({
  // A parent comes before its children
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
    // The data architect gave its classification and retention period in
    // workbook v0.2 (LDATSPR-69, SQ1)
    {
      name: UNIQUE_IDENTIFIERS,
      securityClassificationCode: 'OFFICIAL',
      retentionPeriodDescription: '10 years after animal deceased'
    },
    // Workbook v0.2 drops the next 2 without saying why. They stay in the
    // starting records until the data architect confirms they aren't
    // wanted (decision of 11 December 2026; LDATSPR-69)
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

  // English, except "gwartheg" (Welsh for cattle)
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

  // Added as a Draft (LDATSPR-69, SQ3) with no governance assignments,
  // because there is no person to assign. It has no relationship, and no
  // dates other than its valid from date, the custodian's effective from
  // date and the defaults of any new data asset. Its custodian has no end
  // date and isn't withdrawn (SQ2)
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
