import { collectionNames } from '#/database/collection-names.js'
import { SYSTEM_USER_ID } from '#/repositories/system-attributes.js'
import { primaryQueryOptions } from '#/repositories/query-options.js'

export const REPLACED_CATEGORY_CODES = Object.freeze([
  'CATTLE',
  'PIGS',
  'SHEEP'
])

function categories(db) {
  return db.collection(collectionNames.categories)
}

async function isUsedByADataAsset(db, code) {
  const used = await db
    .collection(collectionNames.dataAssets)
    .countDocuments({ categoryCodes: code }, primaryQueryOptions({ limit: 1 }))

  return used > 0
}

async function reasonToKeep(db, category) {
  if (category.systemCreatedByUserId !== SYSTEM_USER_ID) {
    return 'it was added by a user, not seeded'
  }

  return (await isUsedByADataAsset(db, category.code))
    ? 'a data asset uses it'
    : null
}

async function removeIfNotKept(db, code, logger) {
  const category = await categories(db).findOne({ code }, primaryQueryOptions())
  if (category === null) {
    return null
  }

  const reason = await reasonToKeep(db, category)
  if (reason !== null) {
    logger.warn(
      `Kept the category ${code}, which the data architect replaced, because ${reason}`
    )
    return null
  }

  const { deletedCount } = await categories(db).deleteOne({
    _id: category._id,
    systemCreatedByUserId: SYSTEM_USER_ID
  })
  if (deletedCount !== 1) {
    return null
  }

  if (await isUsedByADataAsset(db, code)) {
    logger.error(
      `The category ${code} was removed, but a data asset now uses it: add the category again`
    )
  }
  return code
}

export const removeReplacedCategories = Object.freeze({
  name: '2026-12-remove-replaced-categories',

  async run({ db, logger }) {
    const results = await Promise.all(
      REPLACED_CATEGORY_CODES.map((code) => removeIfNotKept(db, code, logger))
    )
    const removed = results.filter((code) => code !== null)

    if (removed.length > 0) {
      logger.info(
        `Removed the categories the data architect replaced: ${removed.join(', ')}`
      )
    }
  }
})
