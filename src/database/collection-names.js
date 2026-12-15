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

export const coreCollectionNames = Object.freeze([
  collectionNames.dataAssets,
  collectionNames.organisations,
  collectionNames.people,
  collectionNames.deliveryGroups,
  collectionNames.dataServices,
  collectionNames.informationAssets,
  collectionNames.keywords
])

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

export const supportCollectionNames = Object.freeze([
  collectionNames.dataAssetChanges,
  collectionNames.identifierSequences,
  collectionNames.databaseChanges
])
