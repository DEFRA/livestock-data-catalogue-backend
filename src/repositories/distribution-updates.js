import { Long } from 'mongodb'

import { DISTRIBUTION_MEMBERS } from '#/domain/distributions.js'
import {
  itemsUpdate,
  saveDataAssetUpdate
} from '#/repositories/data-asset-updates.js'
import { idFromText, idToText, newId } from '#/repositories/ids.js'

const DATA_SERVICE_ID = 'dataServiceId'
const BYTE_SIZE = 'byteSizeQuantity'
const NAME = 'name'

const TEXT_FIELDS = new Set(
  DISTRIBUTION_MEMBERS.map(({ field }) => field).filter(
    (field) => field !== DATA_SERVICE_ID && field !== BYTE_SIZE
  )
)

const MAX_INT = 2_147_483_647

function storedByteSize(size) {
  if (!Number.isSafeInteger(size) || size < 0) {
    throw new TypeError('A byte size is a whole number, 0 or more')
  }
  return size > MAX_INT ? Long.fromNumber(size) : size
}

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

export function newDistributionId() {
  return idToText(newId())
}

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
