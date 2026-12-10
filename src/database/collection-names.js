// The catalogue's collections (data model, section 2): plural camelCase of
// each logical entity's name (BQ1). `mongo-locks` belongs to the CDP
// template and isn't listed.
export const collectionNames = Object.freeze({
  dataAssets: 'dataAssets',
  organisations: 'organisations',
  people: 'people',
  deliveryGroups: 'deliveryGroups',
  dataServices: 'dataServices',
  informationAssets: 'informationAssets',
  keywords: 'keywords',
  organisationTypes: 'organisationTypes',
  dataAssetTypes: 'dataAssetTypes',
  domains: 'domains',
  dataAssetLifecycleStates: 'dataAssetLifecycleStates',
  publicationStates: 'publicationStates',
  categories: 'categories',
  jurisdictions: 'jurisdictions',
  dataAssetGovernanceRoles: 'dataAssetGovernanceRoles',
  distributionTypes: 'distributionTypes',
  accessMethods: 'accessMethods',
  distributionFormats: 'distributionFormats',
  authenticationMethods: 'authenticationMethods',
  licences: 'licences',
  dataAssetChanges: 'dataAssetChanges',
  identifierSequences: 'identifierSequences',
  databaseChanges: 'databaseChanges'
})

// The 7 core collections, written through the API
export const coreCollectionNames = Object.freeze([
  collectionNames.dataAssets,
  collectionNames.organisations,
  collectionNames.people,
  collectionNames.deliveryGroups,
  collectionNames.dataServices,
  collectionNames.informationAssets,
  collectionNames.keywords
])

// The 13 reference collections: controlled lists, seeded at start-up, that
// catalogue administrators can add to (data model, section 3.8)
export const referenceCollectionNames = Object.freeze([
  collectionNames.organisationTypes,
  collectionNames.dataAssetTypes,
  collectionNames.domains,
  collectionNames.dataAssetLifecycleStates,
  collectionNames.publicationStates,
  collectionNames.categories,
  collectionNames.jurisdictions,
  collectionNames.dataAssetGovernanceRoles,
  collectionNames.distributionTypes,
  collectionNames.accessMethods,
  collectionNames.distributionFormats,
  collectionNames.authenticationMethods,
  collectionNames.licences
])

// The 3 support collections the service writes itself: the change history,
// the identifier sequence and the one-off data changes already applied
export const supportCollectionNames = Object.freeze([
  collectionNames.dataAssetChanges,
  collectionNames.identifierSequences,
  collectionNames.databaseChanges
])
