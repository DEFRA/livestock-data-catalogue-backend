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

// Why a category can't be removed, or `null` if it can
async function reasonToKeep(db, category) {
  if (category.systemCreatedByUserId !== SYSTEM_USER_ID) {
    return 'it was added by a user, not seeded'
  }

  const used = await db
    .collection(collectionNames.dataAssets)
    .countDocuments(
      { categoryCodes: category.code },
      primaryQueryOptions({ limit: 1 })
    )

  return used > 0 ? 'a data asset uses it' : null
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
  return deletedCount === 1 ? code : null
}

export const removeReplacedCategories = Object.freeze({
  name: '2026-12-remove-replaced-categories',

  async run({ db, logger }) {
    const removed = []

    // One at a time: there are only 3, and the log reads in order
    for await (const code of REPLACED_CATEGORY_CODES) {
      const removedCode = await removeIfNotKept(db, code, logger)
      if (removedCode !== null) {
        removed.push(removedCode)
      }
    }

    if (removed.length > 0) {
      logger.info(
        `Removed the categories the data architect replaced: ${removed.join(', ')}`
      )
    }
  }
})
