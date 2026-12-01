import { isDeepStrictEqual } from 'node:util'

import { ReadPreference } from 'mongodb'

// Validators refuse a bad document outright (data model, section 5)
const VALIDATION_OPTIONS = Object.freeze({
  validationLevel: 'strict',
  validationAction: 'error'
})

// MongoDB's error when the service's user lacks a permission. CDP doesn't
// use Atlas, so a refused command gets this code. Any other error is a real
// fault, and stops start-up.
const UNAUTHORISED_ERROR_CODE = 13

export const validatorFallbacks = Object.freeze({
  createdWithoutValidator: 'created without its validator',
  keptExistingValidator: 'kept its existing validator',
  stillWithoutValidator: 'still has no validator'
})

function isRefused(error) {
  return error?.code === UNAUTHORISED_ERROR_CODE
}

function hasValidator(options, validator) {
  return (
    isDeepStrictEqual(options.validator, validator) &&
    options.validationLevel === VALIDATION_OPTIONS.validationLevel &&
    options.validationAction === VALIDATION_OPTIONS.validationAction
  )
}

// Creates a missing collection with its validator. If the service's user
// isn't allowed to (BQ7), creates it without one (data model, section 7).
async function createCollection(db, { name, validator }) {
  try {
    await db.createCollection(name, { validator, ...VALIDATION_OPTIONS })
    return null
  } catch (error) {
    if (!isRefused(error)) {
      throw error
    }
    await db.createCollection(name)
    return validatorFallbacks.createdWithoutValidator
  }
}

// Puts an existing collection's validator up to date, only if it differs,
// so running again changes nothing. If the service's user isn't allowed to
// run `collMod` (BQ7), the collection keeps the validator it has.
async function updateValidator(db, { name, validator }, options) {
  if (hasValidator(options, validator)) {
    return null
  }

  try {
    await db.command({ collMod: name, validator, ...VALIDATION_OPTIONS })
    return null
  } catch (error) {
    if (!isRefused(error)) {
      throw error
    }
    return options.validator
      ? validatorFallbacks.keptExistingValidator
      : validatorFallbacks.stillWithoutValidator
  }
}

/**
 * Creates each missing collection with its validator, and puts each
 * existing collection's validator up to date. Running it again changes
 * nothing.
 * @param {import('mongodb').Db} db
 * @param {ReadonlyArray<import('./catalogue-collections.js').CatalogueCollection>} collections
 * @returns {Promise<Array<{ name: string, fallback: string }>>} the
 *   collections whose validator couldn't be set, and what happened instead
 */
export async function ensureCollections(db, collections) {
  // From the primary, so a secondary that's behind can't hide a collection
  // that exists, which would then fail to be created again
  const existing = await db
    .listCollections(
      {},
      { nameOnly: false, readPreference: ReadPreference.PRIMARY }
    )
    .toArray()
  const optionsByName = new Map(
    existing.map(({ name, options }) => [name, options])
  )

  const fallbacks = await Promise.all(
    collections.map((collection) =>
      optionsByName.has(collection.name)
        ? updateValidator(db, collection, optionsByName.get(collection.name))
        : createCollection(db, collection)
    )
  )

  return collections
    .map(({ name }, position) => ({ name, fallback: fallbacks[position] }))
    .filter(({ fallback }) => fallback !== null)
}

/**
 * Creates every collection's named indexes. MongoDB leaves an index that
 * already exists with the same name, keys and options as it is.
 * @param {import('mongodb').Db} db
 * @param {ReadonlyArray<import('./catalogue-collections.js').CatalogueCollection>} collections
 */
export async function ensureIndexes(db, collections) {
  await Promise.all(
    collections.map(({ name, indexes }) =>
      db.collection(name).createIndexes(indexes)
    )
  )
}
