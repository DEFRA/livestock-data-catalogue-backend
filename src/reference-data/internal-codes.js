// Codes the service uses in its own records, which no one can add to and
// the API doesn't serve as lists (data model, sections 3.7 and 3.11)

// A keyword's language, as a 2-letter lower-case ISO 639-1 code: English,
// Welsh, Scottish Gaelic or Irish (S14, Q18)
export const keywordLanguageCodes = Object.freeze(['en', 'cy', 'gd', 'ga'])

// The kinds of entry in a data asset's change history
export const changeTypes = Object.freeze({
  created: 'CREATED',
  changed: 'CHANGED',
  published: 'PUBLISHED',
  returnedToDraft: 'RETURNED_TO_DRAFT',
  deprecated: 'DEPRECATED',
  retired: 'RETIRED'
})
export const changeTypeCodes = Object.freeze(Object.values(changeTypes))

// The role a user acted in when they made a change (A9, CAT-NFR-025), or
// SYSTEM when the service made the change itself, such as when it added a
// starting record: there is no user. A user can never act as SYSTEM:
// `roleActedIn` only gives the first 2
export const madeByRoles = Object.freeze({
  catalogueAdministrator: 'CATALOGUE_ADMINISTRATOR',
  dataSteward: 'DATA_STEWARD',
  system: 'SYSTEM'
})
export const madeByRoleCodes = Object.freeze(Object.values(madeByRoles))

// What happened to an item in one of a data asset's lists
export const itemChangeKinds = Object.freeze({
  added: 'ADDED',
  removed: 'REMOVED',
  changed: 'CHANGED',
  withdrawn: 'WITHDRAWN'
})
export const itemChangeKindCodes = Object.freeze(Object.values(itemChangeKinds))

// The seeded publication states and governance roles the service gives
// behaviour to. An administrator can add others to those lists, but they
// have no behaviour until a story gives them some (BQ12), so no data asset
// can enter a new state, and a new role makes no one a Data Steward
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
