import { collectionNames } from '#/database/collection-names.js'
import { frozenList } from '#/reference-data/frozen-list.js'

// The starting values of the 13 reference lists, exactly as the Phase 1
// stories give them (logical model V0.11, section 5; data model, section
// 3.8). Several are proposed, and the data architect confirms them before
// production (BQ5, A10). They're seeded at start-up in every environment:
// a value whose code is missing is added, and nothing is ever overwritten
// or removed, so values a catalogue administrator added survive. To add a
// starting value, add it here: never change or remove one that has been
// seeded in a shared environment.
export const referenceValues = Object.freeze({
  // S02
  [collectionNames.organisationTypes]: frozenList([
    { code: 'GOVERNMENT_DEPARTMENT', name: 'Government Department' },
    { code: 'EXECUTIVE_AGENCY', name: 'Executive Agency' },
    { code: 'ARMS_LENGTH_BODY', name: 'Arms Length Body' },
    { code: 'DEVOLVED_ADMINISTRATION', name: 'Devolved Administration' }
  ]),

  // S08, proposed and needing governance approval
  [collectionNames.dataAssetTypes]: frozenList([
    {
      code: 'MASTER_DATA',
      name: 'Master Data',
      description:
        'Core business entities such as animals, holdings and keepers'
    },
    {
      code: 'REFERENCE_DATA',
      name: 'Reference Data',
      description: 'Controlled lists such as breeds and species'
    },
    {
      code: 'TRANSACTIONAL_DATA',
      name: 'Transactional Data',
      description: 'Events such as movements, births and deaths'
    },
    {
      code: 'ANALYTICAL_DATA',
      name: 'Analytical Data',
      description: 'Derived or aggregated data for reporting and analysis'
    }
  ]),

  // S09
  [collectionNames.domains]: frozenList([
    { code: 'ANIMAL', name: 'Animal' },
    { code: 'HOLDING', name: 'Holding' },
    { code: 'ADDRESS', name: 'Address' },
    { code: 'DISEASE_AND_TESTING', name: 'Disease & Testing' },
    { code: 'ANIMAL_HEALTH', name: 'Animal Health' },
    { code: 'RESTRICTIONS_AND_MARKERS', name: 'Restrictions & Markers' },
    { code: 'ASSURANCE', name: 'Assurance' },
    { code: 'IMPORT_AND_EXPORT', name: 'Import & Export' },
    { code: 'INSPECTION_AND_COMPLIANCE', name: 'Inspection & Compliance' },
    { code: 'OPERATIONAL_INTELLIGENCE', name: 'Operational Intelligence' },
    { code: 'REFERENCE_DATA', name: 'Reference Data' }
  ]),

  // S10
  [collectionNames.dataAssetLifecycleStates]: frozenList([
    {
      code: 'IN_DEVELOPMENT',
      name: 'In Development',
      description: 'Being designed or built; not yet authoritative'
    },
    {
      code: 'ACTIVE',
      name: 'Active',
      description: 'Current and authoritative'
    },
    {
      code: 'DEPRECATED',
      name: 'Deprecated',
      description: 'Still available but being replaced'
    },
    {
      code: 'RETIRED',
      name: 'Retired',
      description: 'No longer maintained or available'
    }
  ]),

  // S11
  [collectionNames.publicationStates]: frozenList([
    {
      code: 'DRAFT',
      name: 'Draft',
      description: 'Being prepared; not visible to catalogue users'
    },
    {
      code: 'PUBLISHED',
      name: 'Published',
      description: 'Visible to catalogue users'
    },
    {
      code: 'DEPRECATED',
      name: 'Deprecated',
      description: 'Visible but flagged as being replaced'
    },
    {
      code: 'RETIRED',
      name: 'Retired',
      description: 'Withdrawn from the catalogue'
    }
  ]),

  // S13: the data architect's starting-records workbook of 8 December 2026
  // gives these 15, in this order (LDATSPR-69). The authoritative
  // vocabulary is still to be confirmed, so no value has a vocabulary
  // reference yet. CATTLE, PIGS and SHEEP, seeded before the workbook,
  // are removed by the one-off change `2026-12-remove-replaced-categories`
  // (src/database/one-off-changes), as seeding never removes a value
  [collectionNames.categories]: frozenList([
    { code: 'ANIMAL_IDENTIFICATION', name: 'Animal Identification' },
    { code: 'MOVEMENT', name: 'Animal Movement' },
    { code: 'HEALTH', name: 'Animal Health' },
    { code: 'HOLDINGS', name: 'Holdings' },
    { code: 'KEEPERS', name: 'Keepers' },
    { code: 'BREEDS', name: 'Breeds' },
    { code: 'SPECIES', name: 'Species' },
    { code: 'OVINE', name: 'Ovine' },
    { code: 'PORCINE', name: 'Porcine' },
    { code: 'CAPRINE', name: 'Caprine' },
    { code: 'CERVINE', name: 'Cervine' },
    { code: 'REGISTRATION', name: 'Animal Registration' },
    { code: 'DEATH', name: 'Animal Death' },
    { code: 'DISEASE', name: 'Disease' },
    { code: 'BOVINE', name: 'Bovine' }
  ]),

  // S15, proposed, using ISO 3166-2:GB codes
  [collectionNames.jurisdictions]: frozenList([
    { code: 'GB-ENG', name: 'England' },
    { code: 'GB-WLS', name: 'Wales' },
    { code: 'GB-SCT', name: 'Scotland' },
    { code: 'GB-NIR', name: 'Northern Ireland' },
    { code: 'GB-GBN', name: 'Great Britain' },
    { code: 'GB-UKM', name: 'United Kingdom' }
  ]),

  // S17
  [collectionNames.dataAssetGovernanceRoles]: frozenList([
    { code: 'DATA_OWNER', name: 'Data Owner' },
    { code: 'DATA_STEWARD', name: 'Data Steward' }
  ]),

  // S19
  [collectionNames.distributionTypes]: frozenList([
    { code: 'API', name: 'API' },
    { code: 'EVENT_STREAM', name: 'Event Stream' },
    { code: 'DOWNLOAD', name: 'Download' },
    { code: 'FILE', name: 'File' },
    { code: 'DATABASE_VIEW', name: 'Database View' }
  ]),

  // S20
  [collectionNames.accessMethods]: frozenList([
    { code: 'REST_API', name: 'REST API' },
    { code: 'EVENT_BUS', name: 'Event Bus' },
    { code: 'DOWNLOAD', name: 'Download' },
    { code: 'DATABASE_QUERY_TOOL', name: 'Database Query Tool' },
    { code: 'FILE_TRANSFER', name: 'File Transfer' }
  ]),

  // S21, with proposed media types. The story gives Avro's as "TBC" and Hard
  // Copy's as "None", so both are seeded with no media type, never with
  // that text
  [collectionNames.distributionFormats]: frozenList([
    { code: 'JSON', name: 'JSON', mediaType: 'application/json' },
    {
      code: 'JSON_CLOUDEVENTS',
      name: 'JSON CloudEvents',
      mediaType: 'application/cloudevents+json'
    },
    { code: 'CSV', name: 'CSV', mediaType: 'text/csv' },
    { code: 'XML', name: 'XML', mediaType: 'application/xml' },
    {
      code: 'PARQUET',
      name: 'Parquet',
      mediaType: 'application/vnd.apache.parquet'
    },
    { code: 'AVRO', name: 'Avro' },
    { code: 'HARD_COPY', name: 'Hard Copy' }
  ]),

  // S22
  [collectionNames.authenticationMethods]: frozenList([
    { code: 'OAUTH2', name: 'OAuth 2.0' },
    { code: 'API_KEY', name: 'API Key' },
    { code: 'MUTUAL_TLS', name: 'Mutual TLS' },
    { code: 'BASIC', name: 'Basic Authentication' },
    { code: 'NONE', name: 'None' }
  ]),

  // S23. Licences have a version and an address, and no description.
  // RESTRICTED and NOT_APPLICABLE are proposed codes
  [collectionNames.licences]: frozenList([
    {
      code: 'OGL',
      name: 'Open Government Licence',
      versionNumber: '3.0',
      reference:
        'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/'
    },
    { code: 'MOU', name: 'Memorandum of Understanding' },
    { code: 'OTHER', name: 'Other' },
    { code: 'RESTRICTED', name: 'Restricted - no reuse licence' },
    { code: 'NOT_APPLICABLE', name: 'Not applicable' }
  ])
})
