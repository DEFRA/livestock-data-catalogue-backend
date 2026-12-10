import { collectionNames } from '#/database/collection-names.js'
import { SYSTEM_USER_ID } from '#/repositories/system-attributes.js'
import { primaryQueryOptions } from '#/repositories/query-options.js'

// The one-off change `2026-12-remove-replaced-categories` (ADR 0008). The
// data architect's workbook of 8 December 2026 replaces the categories
// CATTLE, PIGS and SHEEP with the species ones (LDATSPR-68, LDATSPR-69).
// `dev` had already seeded the 3, and seeding never removes a value, so
// this removes each that was seeded (created by `system`) and that no data
// asset uses. A category a user added with one of these codes, or that a
// data asset uses, is kept, and logged at warn so someone can decide. No
// other reference value is ever removed.

/** The codes of the categories the workbook replaced. */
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

// Why a category can't be removed, or `null` if it can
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

  // Only the seeded document, so a category a user added between the 2
  // reads is never removed
  const { deletedCount } = await categories(db).deleteOne({
    _id: category._id,
    systemCreatedByUserId: SYSTEM_USER_ID
  })
  if (deletedCount !== 1) {
    return null
  }

  // A data asset could have started using the category between the check
  // and the delete: nothing can undo that here, so it's an error for
  // someone to put right by adding the category again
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
    // The 3 are independent, so together, in the order they're listed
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
