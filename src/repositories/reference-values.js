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

// Reference values are only ever added in Phase 1 (BQ5): never changed or
// removed. Codes are unique exactly as typed and names ignoring case, which
// the unique indexes enforce, so 2 people adding the same value at the
// same moment can't both succeed (rules, section 5.2).

const ONE_DOCUMENT = 1

function fieldNamesOf(collectionName) {
  const fieldNames = referenceValueFieldNames[collectionName]

  if (!fieldNames) {
    throw new TypeError(`${collectionName} is not a reference collection`)
  }

  return fieldNames
}

// What the API shows: the value's fields and when it was created, never its
// internal ID or who created it
function shownFields(fieldNames) {
  return Object.fromEntries(
    [...fieldNames, 'systemCreatedDateTime'].map((name) => [name, 1])
  )
}

// Routes validate what users send, but the value is checked here too, so
// only its list's fields, as text, can reach the database: never a query
// operator or a field the list doesn't have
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

// After the unique index refused a value: is its code in use, its name
// (ignoring case), or both? If neither is found again, the index that
// refused it says which. If that's neither either, the refusal isn't about
// the value being in use, so it's passed on as the fault it is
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

/**
 * Every value in a reference list, by name A to Z ignoring case, which the
 * list's unique name index serves.
 * @param {import('mongodb').Db} db
 * @param {string} collectionName one of the 13 reference collections
 * @returns {Promise<object[]>} each value's fields and `systemCreatedDateTime`
 */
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

/**
 * Adds a value to a reference list, unless its code or its name (ignoring
 * case) is in use. When it isn't added, at least one of `codeInUse` and
 * `nameInUse` is true. Any other failure is thrown.
 * @param {import('mongodb').Db} db
 * @param {string} collectionName one of the 13 reference collections
 * @param {Record<string, string>} value its code, name and the list's other fields
 * @param {{ userId: string, now: Date }} change who adds it, and when
 * @returns {Promise<{ added: true, value: object } | { added: false, codeInUse: boolean, nameInUse: boolean }>}
 */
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

/**
 * Whether a reference list holds a value with this code, exactly as typed,
 * such as an organisation's type (S02).
 * @param {import('mongodb').Db} db
 * @param {string} collectionName one of the 13 reference collections
 * @param {string} code
 * @returns {Promise<boolean>}
 */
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

/**
 * The codes a reference list holds, of these, each once, such as the
 * domains a search filters by: one that isn't in the list is left out, so
 * the search ignores it (rules, section 10), or a change refuses it.
 * @param {import('mongodb').Db} db
 * @param {string} collectionName one of the 13 reference collections
 * @param {string[]} codes each a code, exactly as typed, at most 50, or
 *   at most `maxCodes`
 * @param {{ maxCodes?: number, fromPrimary?: boolean }} [options] `maxCodes`
 *   up to 1,000, the most a list sends, for a data asset's categories or
 *   jurisdictions; `fromPrimary` reads from the primary, for a list that
 *   was seeded a moment ago
 * @returns {Promise<string[]>} in no particular order
 */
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
