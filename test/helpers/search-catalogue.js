// The made-up catalogue the prototype's search tests use
// (livestock-data-catalogue-poc, `app/data/catalogue`), copied as fixtures:
// its data assets' identifiers, titles, descriptions, keywords, codes,
// publication states and dates. The prototype's organisation names are
// real, so they're made up here, in the same A to Z order. No code is
// copied (LDAT-213).
import { collectionNames } from '#/database/collection-names.js'
import { searchWordsOf } from '#/domain/search-words.js'
import { idFromText } from '#/repositories/ids.js'
import { validDocument } from '#test/helpers/catalogue-documents.js'
import {
  day,
  insertDataAssets,
  storedDataAsset
} from '#test/helpers/data-assets.js'

/** Made-up organisations, A to Z as the prototype's are. */
export const searchOrganisations = Object.freeze({
  animalHealth: 'Example Animal Health Agency',
  department: 'Example Department',
  livestockInformation: 'Example Livestock Information',
  payments: 'Example Payments Agency',
  scottish: 'Example Scottish Body',
  welsh: 'Example Welsh Body',
  // Own no data asset, so never a facet value
  developmentBoard: 'Example Development Board',
  digitalServices: 'Example Digital Services'
})

/** The prototype's made-up delivery groups. */
export const searchDeliveryGroups = Object.freeze({
  animalAndPlant: 'Animal and Plant Delivery Group',
  farming: 'Farming and Countryside Delivery Group'
})

const MOVEMENT_DESCRIPTION =
  'Movements of cattle, sheep, goats and pigs between holdings. Each record shows the animals moved, the holding they left, the holding they arrived at and the date of the move.'

/** The prototype's 14 data assets: 12 visible, 1 draft and 1 retired. */
export const searchDataAssetFixtures = Object.freeze([
  {
    identifier: 'DA11111',
    titleName: 'Animal Movement',
    description: MOVEMENT_DESCRIPTION,
    publicationStateCode: 'PUBLISHED',
    dataAssetTypeCode: 'TRANSACTIONAL_DATA',
    domainCode: 'ANIMAL',
    categoryCodes: ['MOVEMENT', 'BOVINE', 'OVINE', 'PORCINE'],
    keywordNames: ['Cattle', 'gwartheg', 'Holding', 'Movement'],
    organisation: 'animalHealth',
    deliveryGroup: 'animalAndPlant',
    modificationDate: '2026-10-28',
    metadataDate: '2026-10-28',
    nextReviewDate: '2027-04-15'
  },
  {
    identifier: 'DA11112',
    titleName: 'Animal Identity',
    description:
      'The identity of each animal: its official identifier, species, sex and date of birth.',
    publicationStateCode: 'DRAFT',
    dataAssetTypeCode: 'MASTER_DATA',
    organisation: 'animalHealth'
  },
  {
    identifier: 'DA11113',
    titleName: 'Livestock Holding',
    description:
      'The holdings where livestock are kept, with their County Parish Holding (CPH) numbers, holding types and the species kept there.',
    publicationStateCode: 'PUBLISHED',
    dataAssetTypeCode: 'MASTER_DATA',
    domainCode: 'HOLDING',
    categoryCodes: ['HOLDINGS'],
    keywordNames: ['CPH', 'Holding'],
    organisation: 'payments',
    deliveryGroup: 'animalAndPlant',
    modificationDate: '2026-10-21',
    metadataDate: '2026-10-21',
    nextReviewDate: '2027-06-01'
  },
  {
    identifier: 'DA11114',
    titleName: 'Keeper',
    description:
      'The people and businesses who keep livestock, with the holdings they keep it on.',
    publicationStateCode: 'DEPRECATED',
    dataAssetTypeCode: 'MASTER_DATA',
    domainCode: 'HOLDING',
    categoryCodes: ['KEEPERS'],
    keywordNames: ['Holding', 'Keeper'],
    organisation: 'payments',
    modificationDate: '2026-08-14',
    metadataDate: '2026-09-10'
  },
  {
    identifier: 'DA11115',
    titleName: 'Breed Reference Data',
    description:
      'The breeds of cattle, sheep, goats and pigs, with the code for each breed and the species it belongs to.',
    publicationStateCode: 'PUBLISHED',
    dataAssetTypeCode: 'REFERENCE_DATA',
    domainCode: 'REFERENCE_DATA',
    categoryCodes: ['BREEDS'],
    keywordNames: ['Breed', 'Reference data'],
    organisation: 'livestockInformation',
    modificationDate: '2026-09-30',
    metadataDate: '2026-09-30'
  },
  {
    identifier: 'DA11116',
    titleName: 'Old Holdings',
    description:
      'Holdings registered before 2010. Replaced by Livestock Holding.',
    publicationStateCode: 'RETIRED',
    dataAssetTypeCode: 'MASTER_DATA',
    domainCode: 'HOLDING',
    keywordNames: ['Holding'],
    organisation: 'payments',
    modificationDate: '2019-12-31'
  },
  {
    identifier: 'DA11117',
    titleName: 'Bovine TB Test Results',
    description:
      'The result of every bovine tuberculosis (TB) test on cattle, with the holding, the test type and the date of the test.',
    publicationStateCode: 'PUBLISHED',
    dataAssetTypeCode: 'TRANSACTIONAL_DATA',
    domainCode: 'DISEASE_AND_TESTING',
    categoryCodes: ['DISEASE', 'BOVINE', 'HEALTH'],
    keywordNames: ['Bovine TB', 'Cattle', 'Test results'],
    organisation: 'animalHealth',
    deliveryGroup: 'animalAndPlant',
    modificationDate: '2026-10-30',
    metadataDate: '2026-10-30',
    nextReviewDate: '2026-12-31'
  },
  {
    identifier: 'DA11118',
    titleName: 'Movement Restrictions',
    description:
      'Restrictions on moving animals on or off a holding, for example during a disease outbreak, with the reason and the dates they apply.',
    publicationStateCode: 'PUBLISHED',
    dataAssetTypeCode: 'TRANSACTIONAL_DATA',
    domainCode: 'RESTRICTIONS_AND_MARKERS',
    categoryCodes: ['DISEASE', 'MOVEMENT'],
    keywordNames: ['Movement', 'Restriction'],
    organisation: 'animalHealth',
    modificationDate: '2026-10-14',
    metadataDate: '2026-10-14'
  },
  {
    identifier: 'DA11119',
    titleName: 'Holding Address',
    description:
      'The address of each holding, with its Unique Property Reference Number (UPRN) where it has one.',
    publicationStateCode: 'PUBLISHED',
    dataAssetTypeCode: 'MASTER_DATA',
    domainCode: 'ADDRESS',
    categoryCodes: ['HOLDINGS'],
    keywordNames: ['Address', 'Holding', 'UPRN'],
    organisation: 'payments',
    deliveryGroup: 'farming',
    modificationDate: '2026-09-18',
    metadataDate: '2026-09-18'
  },
  {
    identifier: 'DA1111A',
    titleName: 'Livestock Keeper',
    description:
      'The people and businesses who keep livestock, with the holdings they keep it on and their contact preferences.',
    publicationStateCode: 'PUBLISHED',
    dataAssetTypeCode: 'MASTER_DATA',
    domainCode: 'HOLDING',
    categoryCodes: ['KEEPERS'],
    keywordNames: ['Holding', 'Keeper'],
    organisation: 'payments',
    modificationDate: '2026-10-24',
    metadataDate: '2026-10-24'
  },
  {
    identifier: 'DA1111B',
    titleName: 'Species Reference Data',
    description:
      'The species of livestock the catalogue covers, with the code for each species.',
    publicationStateCode: 'PUBLISHED',
    dataAssetTypeCode: 'REFERENCE_DATA',
    domainCode: 'REFERENCE_DATA',
    categoryCodes: ['SPECIES'],
    keywordNames: ['Reference data', 'Species'],
    organisation: 'livestockInformation',
    modificationDate: '2026-05-11',
    metadataDate: '2026-09-14'
  },
  {
    identifier: 'DA1111D',
    titleName: 'Animal Registrations',
    description:
      'Births and registrations of cattle, sheep and goats in Wales, with the date each animal was registered.',
    publicationStateCode: 'PUBLISHED',
    dataAssetTypeCode: 'TRANSACTIONAL_DATA',
    domainCode: 'ANIMAL',
    categoryCodes: ['REGISTRATION', 'BOVINE', 'OVINE'],
    keywordNames: ['Births', 'Registration'],
    organisation: 'welsh',
    modificationDate: '2026-10-07',
    metadataDate: '2026-10-07'
  },
  {
    identifier: 'DA1111E',
    titleName: 'Animal Deaths',
    description:
      'Deaths of cattle, sheep and pigs in Scotland, with the date and the reason where it is known.',
    publicationStateCode: 'PUBLISHED',
    dataAssetTypeCode: 'TRANSACTIONAL_DATA',
    domainCode: 'ANIMAL',
    categoryCodes: ['DEATH', 'BOVINE', 'OVINE', 'PORCINE'],
    keywordNames: ['Deaths', 'Fallen stock'],
    organisation: 'scottish',
    modificationDate: '2026-10-31',
    metadataDate: '2026-10-31'
  },
  {
    identifier: 'DA1111F',
    titleName: 'Livestock Movement Statistics',
    description:
      'Monthly counts of animal movements by species and region, for reporting and analysis.',
    publicationStateCode: 'PUBLISHED',
    dataAssetTypeCode: 'ANALYTICAL_DATA',
    domainCode: 'OPERATIONAL_INTELLIGENCE',
    categoryCodes: ['MOVEMENT'],
    keywordNames: ['Movement', 'Statistics'],
    organisation: 'department',
    modificationDate: '2026-10-03',
    metadataDate: '2026-10-03'
  }
])

const DATE_FIELDS = Object.freeze([
  'modificationDate',
  'metadataDate',
  'nextReviewDate'
])

/** The titles of the 12 data assets everyone can see, A to Z. */
export const visibleSearchTitles = Object.freeze(
  searchDataAssetFixtures
    .filter(({ publicationStateCode }) =>
      ['PUBLISHED', 'DEPRECATED'].includes(publicationStateCode)
    )
    .map(({ titleName }) => titleName)
    .sort((first, second) => first.localeCompare(second, 'en-GB'))
)

async function insertNamed(db, collectionName, fieldsByKey) {
  const ids = {}

  for (const [key, fields] of Object.entries(fieldsByKey)) {
    const document = { ...validDocument(collectionName), ...fields }
    delete document.parentOrganisationId
    await db.collection(collectionName).insertOne(document)
    ids[key] = document._id.toHexString()
  }

  return ids
}

function storedFixture(fixture, ids, governanceAssignments = []) {
  const { organisation, deliveryGroup, keywordNames = [], ...fields } = fixture
  const dates = Object.fromEntries(
    DATE_FIELDS.filter((name) => fields[name]).map((name) => [
      name,
      day(fields[name])
    ])
  )

  return storedDataAsset({
    ...fields,
    ...dates,
    organisationId: ids.organisations[organisation],
    ...(deliveryGroup && {
      deliveryGroupId: idFromText(ids.deliveryGroups[deliveryGroup])
    }),
    governanceAssignments,
    ...searchWordsOf({ ...fields, keywordNames })
  })
}

/**
 * Inserts the made-up organisations and delivery groups straight into the
 * database.
 * @param {import('mongodb').Db} db
 * @returns {Promise<{ organisations: Record<string, string>, deliveryGroups: Record<string, string> }>}
 *   their internal IDs as text, by key
 */
export async function insertSearchRecords(db) {
  const organisations = await insertNamed(
    db,
    collectionNames.organisations,
    Object.fromEntries(
      Object.entries(searchOrganisations).map(([key, name]) => [key, { name }])
    )
  )
  const deliveryGroups = await insertNamed(
    db,
    collectionNames.deliveryGroups,
    Object.fromEntries(
      Object.entries(searchDeliveryGroups).map(([key, name]) => [
        key,
        {
          name,
          organisationId: idFromText(organisations.digitalServices)
        }
      ])
    )
  )

  return { organisations, deliveryGroups }
}

/**
 * Inserts the made-up data assets straight into the database, linked to
 * the records `insertSearchRecords` inserted.
 * @param {import('mongodb').Db} db
 * @param {{ organisations: Record<string, string>, deliveryGroups: Record<string, string> }} ids
 * @param {Record<string, object[]>} [assignments] stored governance
 *   assignments, by data asset identifier
 */
export async function insertSearchDataAssets(db, ids, assignments = {}) {
  await insertDataAssets(
    db,
    ...searchDataAssetFixtures.map((fixture) =>
      storedFixture(fixture, ids, assignments[fixture.identifier])
    )
  )
}

/**
 * Inserts the made-up organisations, delivery groups and data assets.
 * @param {import('mongodb').Db} db
 * @param {Record<string, object[]>} [assignments] stored governance
 *   assignments, by data asset identifier
 * @returns {Promise<{ organisations: Record<string, string>, deliveryGroups: Record<string, string> }>}
 */
export async function insertSearchCatalogue(db, assignments = {}) {
  const ids = await insertSearchRecords(db)
  await insertSearchDataAssets(db, ids, assignments)
  return ids
}
