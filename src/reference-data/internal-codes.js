export const keywordLanguageCodes = Object.freeze(['en', 'cy', 'gd', 'ga'])

export const changeTypes = Object.freeze({
  created: 'CREATED',
  changed: 'CHANGED',
  published: 'PUBLISHED',
  returnedToDraft: 'RETURNED_TO_DRAFT',
  deprecated: 'DEPRECATED',
  retired: 'RETIRED'
})
export const changeTypeCodes = Object.freeze(Object.values(changeTypes))

export const madeByRoles = Object.freeze({
  catalogueAdministrator: 'CATALOGUE_ADMINISTRATOR',
  dataSteward: 'DATA_STEWARD',
  system: 'SYSTEM'
})
export const madeByRoleCodes = Object.freeze(Object.values(madeByRoles))

export const itemChangeKinds = Object.freeze({
  added: 'ADDED',
  removed: 'REMOVED',
  changed: 'CHANGED',
  withdrawn: 'WITHDRAWN'
})
export const itemChangeKindCodes = Object.freeze(Object.values(itemChangeKinds))

export const publicationStates = Object.freeze({
  draft: 'DRAFT',
  published: 'PUBLISHED',
  deprecated: 'DEPRECATED',
  retired: 'RETIRED'
})
export const governanceRoles = Object.freeze({
  dataOwner: 'DATA_OWNER',
  dataSteward: 'DATA_STEWARD'
})
