import { Long } from 'mongodb'

import { DISTRIBUTION_MEMBERS } from '#/domain/distributions.js'
import {
  itemsUpdate,
  saveDataAssetUpdate
} from '#/repositories/data-asset-updates.js'
import { idFromText, idToText, newId } from '#/repositories/ids.js'

// Changes to a data asset's distributions (S18 to S24, Q27; data model,
// section 3.1.1): each is a change to the data asset, saved only if it's
// still at the revision the user last read (BD7), with its Metadata Date,
// what it does to its publication state and its change history entries,
// all or none where MongoDB runs transactions.

const DATA_SERVICE_ID = 'dataServiceId'
const BYTE_SIZE = 'byteSizeQuantity'
const NAME = 'name'

// The fields held as text: the attributes and the codes
const TEXT_FIELDS = new Set(
  DISTRIBUTION_MEMBERS.map(({ field }) => field).filter(
    (field) => field !== DATA_SERVICE_ID && field !== BYTE_SIZE
  )
)

// The largest whole number a BSON int holds
const MAX_INT = 2_147_483_647

// A file can be bigger than 2 GB, which an int can't hold, so a larger
// size is stored as a long (data model, section 3.1.1)
function storedByteSize(size) {
  if (!Number.isSafeInteger(size) || size < 0) {
    throw new TypeError('A byte size is a whole number, 0 or more')
  }
  return size > MAX_INT ? Long.fromNumber(size) : size
}

/**
 * A distribution as it's stored, from how the routes and rules use it:
 * its `id` as its `_id` and its data service's as BSON UUIDs, which throws
 * a TypeError for anything but an internal ID, as text, and its byte size
 * as an int, or a long when it's over 2 GB. Routes validate what users
 * send, but the fields are checked here too, so only a distribution's own
 * values can reach the database.
 * @param {{ id: string, name: string } & Record<string, unknown>} distribution
 * @returns {object}
 */
export function toStoredDistribution({
  id,
  dataServiceId,
  byteSizeQuantity,
  ...fields
}) {
  if (
    typeof fields[NAME] !== 'string' ||
    !Object.entries(fields).every(
      ([field, value]) => TEXT_FIELDS.has(field) && typeof value === 'string'
    )
  ) {
    throw new TypeError(
      "A distribution's name, codes, addresses and other text are text"
    )
  }

  return {
    _id: idFromText(id),
    ...fields,
    ...(dataServiceId !== undefined && {
      [DATA_SERVICE_ID]: idFromText(dataServiceId)
    }),
    ...(byteSizeQuantity !== undefined && {
      [BYTE_SIZE]: storedByteSize(byteSizeQuantity)
    })
  }
}

/**
 * A new distribution's internal ID, as text, made before it's saved, so
 * its change history entry can name it.
 * @returns {string}
 */
export function newDistributionId() {
  return idToText(newId())
}

/**
 * Adds a distribution to a data asset (S18), only if it's still at the
 * revision the user last read, and sets its Metadata Date and, with its
 * change history entries, what the change does to its publication state.
 * The caller checks the rules first.
 * @param {{ db: import('mongodb').Db, client: import('mongodb').MongoClient, transactionsSupported: boolean, logger: object }} database
 * @param {object} change
 * @param {string} change.id the data asset's internal ID, as text
 * @param {number} change.revision the revision the user last read
 * @param {object} change.distribution with its new internal ID, from
 *   `newDistributionId`
 * @param {Date} change.today its new Metadata Date
 * @param {boolean} change.returnedToDraft whether the change sends it back
 *   to Draft
 * @param {object[]} change.entries its change history entries
 * @param {string} change.userId the user's Entra Object ID
 * @param {Date} change.now
 * @returns {Promise<{ outcome: string, dataAsset?: object }>}
 */
export function addDistribution(
  database,
  { distribution, today, returnedToDraft, ...change }
) {
  return saveDataAssetUpdate(database, {
    ...change,
    update: itemsUpdate(
      { $push: { distributions: toStoredDistribution(distribution) } },
      { today, returnedToDraft }
    )
  })
}

/**
 * Saves a data asset's distributions after one of them changed (S18 to
 * S24), only if it's still at the revision the user last read, as
 * `addDistribution` saves one. The revision guard means the list the
 * caller changed is the one stored, so the whole list is written.
 * @param {{ db: import('mongodb').Db, client: import('mongodb').MongoClient, transactionsSupported: boolean, logger: object }} database
 * @param {object} change as `addDistribution` takes it, with
 * @param {object[]} change.distributions every distribution, with the
 *   changed one, instead of `distribution`
 * @returns {Promise<{ outcome: string, dataAsset?: object }>}
 */
export function changeDistribution(
  database,
  { distributions, today, returnedToDraft, ...change }
) {
  return saveDataAssetUpdate(database, {
    ...change,
    update: itemsUpdate(
      { $set: { distributions: distributions.map(toStoredDistribution) } },
      { today, returnedToDraft }
    )
  })
}

/**
 * Removes a distribution from a data asset (Q27), only if it's still at
 * the revision the user last read, as `addDistribution` saves one. The
 * caller checks the data asset has it.
 * @param {{ db: import('mongodb').Db, client: import('mongodb').MongoClient, transactionsSupported: boolean, logger: object }} database
 * @param {object} change as `addDistribution` takes it, with
 * @param {string} change.distributionId its internal ID, as text, instead
 *   of `distribution`
 * @returns {Promise<{ outcome: string, dataAsset?: object }>}
 */
export function removeDistribution(
  database,
  { distributionId, today, returnedToDraft, ...change }
) {
  return saveDataAssetUpdate(database, {
    ...change,
    update: itemsUpdate(
      { $pull: { distributions: { _id: idFromText(distributionId) } } },
      { today, returnedToDraft }
    )
  })
}
