import { MAX_REFERENCE_LIST_VALUES } from '#/common/constants/limits.js'
import { LOWER_CASE_UUID_PATTERN } from '#/common/constants/patterns.js'
import { collectionNames } from '#/database/collection-names.js'
import { unknownCodeDetail } from '#/domain/reference-values.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'
import { MAX_VALIDATION_ERRORS } from '#/json-api/validation-errors.js'
import { updateFrequencies } from '#/reference-data/code-lists.js'
import { codesOf } from '#/reference-data/frozen-list.js'
import { findDeliveryGroups } from '#/repositories/delivery-groups.js'
import { findPeople } from '#/repositories/people.js'
import { findKnownCodes } from '#/repositories/reference-values.js'
import { findSupportingRecords } from '#/repositories/supporting-records.js'

// The rules, section 5, step 7, for a change to a data asset's details:
// every code is in its list, and every linked record exists (rules, section
// 5.1; A1). Every problem is reported at once, each pointing at the member
// in the request, and a linkage `id` that isn't a UUID counts as one that
// names no record.

const UPDATE_FREQUENCY_CODES = Object.freeze(codesOf(updateFrequencies))

// Codes from the reference lists in the database: the field each is saved
// in, its relationship, its list and the list's name in the stories' words
const DATABASE_CODES = Object.freeze([
  [
    'dataAssetTypeCode',
    'dataAssetType',
    collectionNames.dataAssetTypes,
    'Data Asset Type'
  ],
  ['domainCode', 'domain', collectionNames.domains, 'Domain'],
  [
    'lifecycleStateCode',
    'lifecycleState',
    collectionNames.dataAssetLifecycleStates,
    'Data Asset Lifecycle State'
  ],
  ['categoryCodes', 'categories', collectionNames.categories, 'Category'],
  [
    'jurisdictionCodes',
    'jurisdictions',
    collectionNames.jurisdictions,
    'Jurisdiction'
  ]
])

// Links to registered people: "choose a registered Person" (S06)
const PEOPLE_LINKS = Object.freeze([
  ['creatorPersonId', 'creator'],
  ['lastReviewedByPersonId', 'lastReviewedBy'],
  ['approvedByPersonId', 'approvedBy']
])

function asList(value) {
  return Array.isArray(value) ? value : [value]
}

function isInternalId(id) {
  return LOWER_CASE_UUID_PATTERN.test(id)
}

// Where a value is in the request: the relationship, or the item in a list
function pointerTo(relationships, name, value) {
  const { data } = relationships[name]
  const base = `/data/relationships/${name}`
  return Array.isArray(data)
    ? `${base}/data/${data.findIndex((linkage) => linkage.id === value)}`
    : base
}

function unknownErrors(unknown, relationships, name, code, detailOf) {
  return unknown.map((value) =>
    errorObject(code, {
      ...(detailOf && { detail: detailOf(value) }),
      source: { pointer: pointerTo(relationships, name, value) }
    })
  )
}

/**
 * 404 UNKNOWN_CODE, in the stories' words, for each code a change sets
 * that isn't in its reference list in the database, pointing at its
 * relationship or list item.
 * @param {import('mongodb').Db} db
 * @param {Record<string, unknown>} set the fields the change sets
 * @param {Record<string, object>} relationships the request's relationships
 * @param {readonly (readonly string[])[]} [lists] each code's field, its
 *   relationship, its list and the list's name in the stories' words
 * @returns {Promise<object[]>} the JSON:API error objects
 */
export async function databaseCodeErrors(
  db,
  set,
  relationships,
  lists = DATABASE_CODES
) {
  const errors = await Promise.all(
    lists
      .filter(([field]) => set[field] !== undefined)
      .map(async ([field, name, collectionName, listName]) => {
        const codes = asList(set[field])
        const known = new Set(
          await findKnownCodes(db, collectionName, codes, {
            maxCodes: MAX_REFERENCE_LIST_VALUES
          })
        )
        return unknownErrors(
          codes.filter((code) => !known.has(code)),
          relationships,
          name,
          'UNKNOWN_CODE',
          (code) => unknownCodeDetail(code, listName)
        )
      })
  )
  return errors.flat()
}

// The update frequencies are a code list held in code (data model,
// section 3.9)
function updateFrequencyErrors({ updateFrequencyCode }, relationships) {
  if (
    updateFrequencyCode === undefined ||
    UPDATE_FREQUENCY_CODES.includes(updateFrequencyCode)
  ) {
    return []
  }
  return unknownErrors(
    [updateFrequencyCode],
    relationships,
    'updateFrequency',
    'UNKNOWN_CODE',
    (code) => unknownCodeDetail(code, 'Update Frequency')
  )
}

// The IDs of these that name a record, with `find` reading those that
// exist by their internal IDs
async function knownIds(ids, find) {
  const wellFormed = ids.filter(isInternalId)
  const found = wellFormed.length > 0 ? await find(wellFormed) : []
  return new Set(found.map(({ id }) => id))
}

async function peopleErrors(db, set, relationships) {
  const links = PEOPLE_LINKS.filter(([field]) => set[field] !== undefined)
  const known = await knownIds(
    links.map(([field]) => set[field]),
    (ids) => findPeople(db, ids)
  )

  return links
    .filter(([field]) => !known.has(set[field]))
    .flatMap(([field, name]) =>
      unknownErrors(
        [set[field]],
        relationships,
        name,
        'CHOOSE_REGISTERED_PERSON'
      )
    )
}

/**
 * A 404 with this code when a change links to a record that doesn't exist:
 * a linkage `id` that isn't a UUID counts as one that doesn't.
 * @param {import('mongodb').Db} db
 * @param {Record<string, unknown>} set the fields the change sets
 * @param {Record<string, object>} relationships the request's relationships
 * @param {{ field: string, name: string, code: string, find: (db: import('mongodb').Db, ids: string[]) => Promise<{ id: string }[]> }} link
 * @returns {Promise<object[]>} the JSON:API error objects
 */
export async function linkErrors(
  db,
  set,
  relationships,
  { field, name, code, find }
) {
  if (set[field] === undefined) {
    return []
  }

  const known = await knownIds([set[field]], (ids) => find(db, ids))
  return known.has(set[field])
    ? []
    : unknownErrors([set[field]], relationships, name, code)
}

async function keywordsAndErrors(db, { keywordIds }, relationships) {
  if (keywordIds === undefined) {
    return { keywords: [], errors: [] }
  }

  const wellFormed = keywordIds.filter(isInternalId)
  const keywords =
    wellFormed.length > 0
      ? await findSupportingRecords(db, collectionNames.keywords, wellFormed)
      : []
  const known = new Set(keywords.map(({ id }) => id))

  return {
    keywords,
    errors: unknownErrors(
      keywordIds.filter((id) => !known.has(id)),
      relationships,
      'keywords',
      'UNKNOWN_KEYWORD'
    )
  }
}

/**
 * Checks every code and linked record a change sets exists (rules,
 * section 5, step 7): 404 UNKNOWN_CODE in the stories' words, such as
 * `"CHARITY" is not a recognised Category`, UNKNOWN_DELIVERY_GROUP,
 * UNKNOWN_INFORMATION_ASSET, UNKNOWN_KEYWORD or CHOOSE_REGISTERED_PERSON,
 * every one at once, up to 50.
 * @param {import('mongodb').Db} db
 * @param {Record<string, unknown>} set the fields the change sets, by the
 *   names they're saved in
 * @param {Record<string, object>} relationships the request's
 *   relationships, to point at the member at fault
 * @returns {Promise<{ keywords: object[] }>} the keywords the change sets,
 *   which exist, with their names
 */
export async function assertReferencesExist(db, set, relationships) {
  const [codes, people, deliveryGroup, informationAsset, keywordCheck] =
    await Promise.all([
      databaseCodeErrors(db, set, relationships),
      peopleErrors(db, set, relationships),
      linkErrors(db, set, relationships, {
        field: 'deliveryGroupId',
        name: 'deliveryGroup',
        code: 'UNKNOWN_DELIVERY_GROUP',
        find: findDeliveryGroups
      }),
      linkErrors(db, set, relationships, {
        field: 'informationAssetId',
        name: 'informationAsset',
        code: 'UNKNOWN_INFORMATION_ASSET',
        find: (database, ids) =>
          findSupportingRecords(
            database,
            collectionNames.informationAssets,
            ids
          )
      }),
      keywordsAndErrors(db, set, relationships)
    ])
  const errors = [
    ...codes,
    ...updateFrequencyErrors(set, relationships),
    ...people,
    ...deliveryGroup,
    ...informationAsset,
    ...keywordCheck.errors
  ]

  if (errors.length > 0) {
    // As many as a request's validation errors, so one request can't make
    // an unbounded number
    throw jsonApiError(errors.slice(0, MAX_VALIDATION_ERRORS))
  }

  return { keywords: keywordCheck.keywords }
}
