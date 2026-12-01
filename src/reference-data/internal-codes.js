// Codes the service uses in its own records, which no one can add to and
// the API doesn't serve as lists (data model, sections 3.7 and 3.11)

// A keyword's language, as a 2-letter lower-case ISO 639-1 code: English,
// Welsh, Scottish Gaelic or Irish (S14, Q18)
export const keywordLanguageCodes = Object.freeze(['en', 'cy', 'gd', 'ga'])

// The kinds of entry in a data asset's change history
export const changeTypeCodes = Object.freeze([
  'CREATED',
  'CHANGED',
  'PUBLISHED',
  'RETURNED_TO_DRAFT',
  'DEPRECATED',
  'RETIRED'
])

// The role a user acted in when they made a change (A9, CAT-NFR-025)
export const madeByRoles = Object.freeze({
  catalogueAdministrator: 'CATALOGUE_ADMINISTRATOR',
  dataSteward: 'DATA_STEWARD'
})
export const madeByRoleCodes = Object.freeze(Object.values(madeByRoles))

// What happened to an item in one of a data asset's lists
export const itemChangeKindCodes = Object.freeze([
  'ADDED',
  'REMOVED',
  'CHANGED',
  'WITHDRAWN'
])
