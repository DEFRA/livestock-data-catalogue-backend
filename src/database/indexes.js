import {
  collectionNames,
  referenceCollectionNames
} from '#/database/collection-names.js'
import {
  CASE_INSENSITIVE_COLLATION,
  sortOrder
} from '#/common/constants/database.js'

// Every index the catalogue's queries need, each with an explicit name
// `idx_<collection>_<field>[_<field>]` (data model, section 4). Changing an
// index that exists in a shared environment means adding a new one: MongoDB
// refuses an index with an existing name and different keys or options, and
// start-up then fails.

const { ascending, descending } = sortOrder
const unique = { unique: true }
const ignoringCase = { collation: CASE_INSENSITIVE_COLLATION }
const uniqueIgnoringCase = { ...unique, ...ignoringCase }

/**
 * An index named after its collection and fields, with dots in a field's
 * path written as `_`.
 * @param {string} collectionName
 * @param {Record<string, 1 | -1>} key
 * @param {object} [options] such as `unique` and `collation`
 */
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
    // "Recently updated" sorts by Modification Date, then by title (rules,
    // section 10), and every sort by title uses the case-insensitive
    // collation, which only an index with the same collation can serve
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
  // A one-off data change is recorded once, by its name
  [databaseChanges]: [index(databaseChanges, { name: ascending }, unique)]
})
