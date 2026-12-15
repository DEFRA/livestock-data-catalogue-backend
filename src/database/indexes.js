import {
  collectionNames,
  referenceCollectionNames
} from '#/database/collection-names.js'
import {
  CASE_INSENSITIVE_COLLATION,
  sortOrder
} from '#/common/constants/database.js'

const { ascending, descending } = sortOrder
const unique = { unique: true }
const ignoringCase = { collation: CASE_INSENSITIVE_COLLATION }
const uniqueIgnoringCase = { ...unique, ...ignoringCase }

function index(collectionName, key, options = {}) {
  const fields = Object.keys(key).map((field) => field.replaceAll('.', '_'))

  return {
    name: ['idx', collectionName, ...fields].join('_'),
    key,
    ...options
  }
}

const {
  dataAssets,
  organisations,
  people,
  deliveryGroups,
  dataServices,
  informationAssets,
  keywords,
  dataAssetChanges,
  identifierSequences,
  databaseChanges
} = collectionNames

export const catalogueIndexes = Object.freeze({
  [dataAssets]: [
    index(dataAssets, { identifier: ascending }, unique),
    index(dataAssets, { titleName: ascending }, uniqueIgnoringCase),
    index(
      dataAssets,
      { publicationStateCode: ascending, titleName: ascending },
      ignoringCase
    ),
    index(dataAssets, {
      publicationStateCode: ascending,
      modificationDate: descending
    }),
    index(
      dataAssets,
      {
        publicationStateCode: ascending,
        modificationDate: descending,
        titleName: ascending
      },
      ignoringCase
    ),
    index(dataAssets, { systemSearchWords: ascending }),
    index(dataAssets, { 'governanceAssignments.personId': ascending }),
    index(dataAssets, { 'relationships.targetResourceIdentifier': ascending })
  ],
  [organisations]: [
    index(organisations, { name: ascending }, uniqueIgnoringCase),
    index(organisations, { parentOrganisationId: ascending })
  ],
  [people]: [index(people, { entraObjectId: ascending }, unique)],
  [deliveryGroups]: [
    index(deliveryGroups, { name: ascending }, uniqueIgnoringCase)
  ],
  [dataServices]: [
    index(dataServices, { titleName: ascending }, uniqueIgnoringCase)
  ],
  [informationAssets]: [
    index(informationAssets, { name: ascending }, uniqueIgnoringCase)
  ],
  [keywords]: [index(keywords, { name: ascending }, uniqueIgnoringCase)],
  ...Object.fromEntries(
    referenceCollectionNames.map((collectionName) => [
      collectionName,
      [
        index(collectionName, { code: ascending }, unique),
        index(collectionName, { name: ascending }, uniqueIgnoringCase)
      ]
    ])
  ),
  [dataAssetChanges]: [
    index(dataAssetChanges, {
      dataAssetId: ascending,
      systemCreatedDateTime: descending
    })
  ],
  [identifierSequences]: [
    index(identifierSequences, { name: ascending }, unique)
  ],
  [databaseChanges]: [index(databaseChanges, { name: ascending }, unique)]
})
