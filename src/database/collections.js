import { isDeepStrictEqual } from 'node:util'

import { ReadPreference } from 'mongodb'

const VALIDATION_OPTIONS = Object.freeze({
  validationLevel: 'strict',
  validationAction: 'error'
})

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

export async function ensureCollections(db, collections) {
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

export async function ensureIndexes(db, collections) {
  await Promise.all(
    collections.map(({ name, indexes }) =>
      db.collection(name).createIndexes(indexes)
    )
  )
}
