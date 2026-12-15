import {
  MAX_FILTER_VALUES,
  MAX_REFERENCE_LIST_VALUES
} from '#/common/constants/limits.js'
import { CODE_PATTERN } from '#/common/constants/patterns.js'
import { referenceValueFieldNames } from '#/database/validators/reference-values.js'
import { isDuplicateKey } from '#/repositories/duplicate-keys.js'
import { newId } from '#/repositories/ids.js'
import {
  caseInsensitiveQueryOptions,
  primaryQueryOptions,
  queryOptions,
  sortedByTitleOptions
} from '#/repositories/query-options.js'
import { createdAttributes } from '#/repositories/system-attributes.js'

const ONE_DOCUMENT = 1

function fieldNamesOf(collectionName) {
  const fieldNames = referenceValueFieldNames[collectionName]

  if (!fieldNames) {
    throw new TypeError(`${collectionName} is not a reference collection`)
  }

  return fieldNames
}

function shownFields(fieldNames) {
  return Object.fromEntries(
    [...fieldNames, 'systemCreatedDateTime'].map((name) => [name, 1])
  )
}

function assertStorable(value, fieldNames) {
  const storable =
    typeof value.code === 'string' &&
    typeof value.name === 'string' &&
    Object.entries(value).every(
      ([name, field]) => fieldNames.includes(name) && typeof field === 'string'
    )

  if (!storable) {
    throw new TypeError(
      "A reference value must have a code, a name and only its list's other fields, as text"
    )
  }
}

async function findWhatIsInUse(collection, { code, name }, duplicateKeyError) {
  const [codeCount, nameCount] = await Promise.all([
    collection.countDocuments({ code }, queryOptions({ limit: ONE_DOCUMENT })),
    collection.countDocuments(
      { name },
      caseInsensitiveQueryOptions({ limit: ONE_DOCUMENT })
    )
  ])
  const refusedBy = Object.keys(duplicateKeyError.keyPattern ?? {})
  const codeInUse = codeCount > 0 || refusedBy.includes('code')
  const nameInUse = nameCount > 0 || refusedBy.includes('name')

  if (!codeInUse && !nameInUse) {
    throw duplicateKeyError
  }

  return { codeInUse, nameInUse }
}

export async function listReferenceValues(db, collectionName) {
  const fieldNames = fieldNamesOf(collectionName)

  return db
    .collection(collectionName)
    .find(
      {},
      sortedByTitleOptions('name', {
        projection: { _id: 0, ...shownFields(fieldNames) },
        limit: MAX_REFERENCE_LIST_VALUES
      })
    )
    .toArray()
}

export async function addReferenceValue(
  db,
  collectionName,
  value,
  { userId, now }
) {
  const fieldNames = fieldNamesOf(collectionName)
  assertStorable(value, fieldNames)

  const fields = { ...value }
  const collection = db.collection(collectionName)

  try {
    await collection.insertOne({
      _id: newId(),
      ...fields,
      ...createdAttributes({ userId, now })
    })
  } catch (error) {
    if (!isDuplicateKey(error)) {
      throw error
    }

    return {
      added: false,
      ...(await findWhatIsInUse(collection, fields, error))
    }
  }

  return { added: true, value: { ...fields, systemCreatedDateTime: now } }
}

export async function referenceValueExists(db, collectionName, code) {
  fieldNamesOf(collectionName)

  if (typeof code !== 'string') {
    throw new TypeError("A reference value's code is text")
  }

  const count = await db
    .collection(collectionName)
    .countDocuments({ code }, queryOptions({ limit: ONE_DOCUMENT }))
  return count > 0
}

export async function findKnownCodes(
  db,
  collectionName,
  codes,
  { maxCodes = MAX_FILTER_VALUES, fromPrimary = false } = {}
) {
  fieldNamesOf(collectionName)

  if (
    !Array.isArray(codes) ||
    codes.length > Math.min(maxCodes, MAX_REFERENCE_LIST_VALUES) ||
    !codes.every((code) => typeof code === 'string' && CODE_PATTERN.test(code))
  ) {
    throw new TypeError(
      `At most ${maxCodes} reference value codes, as text such as ANIMAL, are read at once`
    )
  }

  const unique = [...new Set(codes)]
  if (unique.length === 0) {
    return []
  }

  const options = fromPrimary ? primaryQueryOptions : queryOptions
  const values = await db
    .collection(collectionName)
    .find(
      { code: { $in: unique } },
      options({ projection: { _id: 0, code: 1 }, limit: unique.length })
    )
    .toArray()

  return values.map(({ code }) => code)
}
