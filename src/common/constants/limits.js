// Request bodies are at most 64 KB (API, section 10): anything larger gets
// 413 TOO_LARGE before it's read
export const MAX_PAYLOAD_BYTES = 64 * 1024

// Field lengths agreed with the data architect (data model, section 1; Q31
// and BQ6): titles and names, descriptions and other text, addresses and
// codes. The API's Joi schemas and the database's validators share them.
export const MAX_NAME_LENGTH = 200
export const MAX_TEXT_LENGTH = 2000
export const MAX_ADDRESS_LENGTH = 2048
export const MAX_CODE_LENGTH = 50

// The most values a reference list sends. Each holds tens of values, so
// this only stops a list query ever being unbounded
export const MAX_REFERENCE_LIST_VALUES = 1000

// A data asset's review frequency, in months (prototype decision D29)
export const MIN_REVIEW_FREQUENCY_MONTHS = 1
export const MAX_REVIEW_FREQUENCY_MONTHS = 120

// The most items in each list held in a data asset, so its document stays
// small (data model, section 6; BQ6). Categories and jurisdictions are
// limited by the size of their reference lists instead.
export const MAX_DATA_ASSET_LIST_ITEMS = Object.freeze({
  distributions: 50,
  governanceAssignments: 200,
  custodians: 50,
  relationships: 100,
  keywordIds: 30
})

// The most organisations the hierarchy check reads at once. The catalogue
// holds tens, so this only stops the read ever being unbounded. A larger
// hierarchy can't be checked whole, so a change of parent then fails
// rather than risk a cycle
export const MAX_ORGANISATIONS_IN_HIERARCHY = 10_000

// The most values one search filter takes, such as domain codes or
// organisation IDs (the OpenAPI document's `CodeList` and `UuidList`)
export const MAX_FILTER_VALUES = 50
