import { sortOrder } from '#/common/constants/database.js'
import { LOWER_CASE_UUID_PATTERN } from '#/common/constants/patterns.js'
import { collectionNames } from '#/database/collection-names.js'
import { isDuplicateKeyOn } from '#/repositories/duplicate-keys.js'
import { idFromText, idToText, newId } from '#/repositories/ids.js'
import {
  primaryQueryOptions,
  queryOptions
} from '#/repositories/query-options.js'
import {
  SHOWN_SYSTEM_FIELDS,
  onlyShownFields,
  shownFieldsProjection
} from '#/repositories/shown-fields.js'
import { createdAndUpdatedAttributes } from '#/repositories/system-attributes.js'

// A registered person is only their Microsoft Entra Object ID and their
// organisation (S03, Q34; data model, section 3.3). Their name and email
// address are read from Entra ID when they're shown, never stored. Each
// Entra Object ID is registered once, which the unique index enforces, so 2
// registrations at the same moment can't both win.

const ENTRA_OBJECT_ID_FIELD = 'entraObjectId'
const ORGANISATION_FIELD = 'organisationId'

// What the API shows: never who registered them
const SHOWN_FIELDS = shownFieldsProjection([
  ENTRA_OBJECT_ID_FIELD,
  ORGANISATION_FIELD,
  ...SHOWN_SYSTEM_FIELDS
])
const ID_ONLY = Object.freeze({ _id: 1 })

// Names aren't stored, so people are listed by Entra Object ID, which the
// unique index serves: a fixed order, so pages never overlap
const BY_ENTRA_OBJECT_ID = Object.freeze({
  [ENTRA_OBJECT_ID_FIELD]: sortOrder.ascending
})

/** The most Entra Object IDs a search for registered people looks for. */
export const MAX_SEARCHED_ENTRA_OBJECT_IDS = 5000

// The most people read by internal ID at once: everyone a data asset can
// name, its assignments and its creator, last reviewer and approver
const MAX_PEOPLE_READ_AT_ONCE = 250

function people(db) {
  return db.collection(collectionNames.people)
}

// A person as the routes use them: IDs as text, and only the fields they
// have
function toPerson({ _id, organisationId, ...fields }) {
  return {
    id: idToText(_id),
    ...fields,
    organisationId: idToText(organisationId)
  }
}

function isEntraObjectId(value) {
  return typeof value === 'string' && LOWER_CASE_UUID_PATTERN.test(value)
}

// Routes validate what users send, but each Entra Object ID is checked here
// too, so only a lower-case GUID can reach a query: never a query operator
function assertEntraObjectId(value) {
  if (!isEntraObjectId(value)) {
    throw new TypeError('An Entra Object ID must be a lower-case GUID')
  }
}

function assertEntraObjectIds(values) {
  if (
    !Array.isArray(values) ||
    values.length > MAX_SEARCHED_ENTRA_OBJECT_IDS ||
    !values.every(isEntraObjectId)
  ) {
    throw new TypeError(
      `A search looks for at most ${MAX_SEARCHED_ENTRA_OBJECT_IDS} Entra Object IDs, each a lower-case GUID`
    )
  }
}

async function readPage(db, filter, { skip, limit }) {
  const total = await people(db).countDocuments(filter, queryOptions())

  if (skip >= total) {
    return { total, people: [] }
  }

  const documents = await people(db)
    .find(
      filter,
      queryOptions({
        projection: SHOWN_FIELDS,
        sort: BY_ENTRA_OBJECT_ID,
        skip,
        limit
      })
    )
    .toArray()

  return { total, people: documents.map(toPerson) }
}

/**
 * A page of registered people, by Entra Object ID, and how many there are.
 * A page past the last is read as empty, without asking MongoDB to skip
 * past everyone.
 * @param {import('mongodb').Db} db
 * @param {{ skip: number, limit: number }} page
 * @returns {Promise<{ total: number, people: object[] }>}
 */
export async function listPeople(db, page) {
  return readPage(db, {}, page)
}

/**
 * A page of the registered people with these Entra Object IDs, by Entra
 * Object ID, and how many there are: the people a name search found in
 * Microsoft Entra ID who are registered.
 * @param {import('mongodb').Db} db
 * @param {string[]} entraObjectIds lower-case GUIDs, at most 5,000
 * @param {{ skip: number, limit: number }} page
 * @returns {Promise<{ total: number, people: object[] }>}
 */
export async function listPeopleWithEntraObjectIds(db, entraObjectIds, page) {
  assertEntraObjectIds(entraObjectIds)

  if (entraObjectIds.length === 0) {
    return { total: 0, people: [] }
  }

  return readPage(
    db,
    { [ENTRA_OBJECT_ID_FIELD]: { $in: entraObjectIds } },
    page
  )
}

/**
 * One registered person, or `null` if there's none with this ID.
 * @param {import('mongodb').Db} db
 * @param {string} id their internal ID, as lower-case UUID text
 * @returns {Promise<object | null>}
 */
export async function findPerson(db, id) {
  const document = await people(db).findOne(
    { _id: idFromText(id) },
    queryOptions({ projection: SHOWN_FIELDS })
  )

  return document && toPerson(document)
}

/**
 * The registered people with these internal IDs who exist, such as the
 * people a data asset names. Each is read once.
 * @param {import('mongodb').Db} db
 * @param {string[]} ids internal IDs, as lower-case UUID text, at most 250
 * @returns {Promise<object[]>}
 */
export async function findPeople(db, ids) {
  const unique = [...new Set(ids)]

  if (unique.length > MAX_PEOPLE_READ_AT_ONCE) {
    throw new TypeError(
      `At most ${MAX_PEOPLE_READ_AT_ONCE} people are read at once`
    )
  }

  if (unique.length === 0) {
    return []
  }

  const documents = await people(db)
    .find(
      { _id: { $in: unique.map(idFromText) } },
      queryOptions({ projection: SHOWN_FIELDS, limit: unique.length })
    )
    .toArray()

  return documents.map(toPerson)
}

/**
 * The internal ID of the registered person with this Entra Object ID, or
 * `null` if they aren't registered. Read from the primary, so a person
 * registered a moment ago is found.
 * @param {import('mongodb').Db} db
 * @param {string} entraObjectId a lower-case GUID
 * @returns {Promise<string | null>}
 */
export async function findPersonIdByEntraObjectId(db, entraObjectId) {
  assertEntraObjectId(entraObjectId)

  const document = await people(db).findOne(
    { [ENTRA_OBJECT_ID_FIELD]: entraObjectId },
    primaryQueryOptions({ projection: ID_ONLY })
  )

  return document && idToText(document._id)
}

/**
 * Registers a person with their Entra Object ID and organisation, unless
 * they're already registered. The caller checks the organisation exists and
 * that Microsoft Entra ID knows them. Any other failure is thrown.
 * @param {import('mongodb').Db} db
 * @param {{ entraObjectId: string, organisationId: string }} fields the
 *   organisation's internal ID as text
 * @param {{ userId: string, now: Date }} change who registers them, and when
 * @returns {Promise<{ added: true, person: object } | { added: false }>}
 */
export async function addPerson(
  db,
  { entraObjectId, organisationId },
  { userId, now }
) {
  assertEntraObjectId(entraObjectId)

  const document = {
    _id: newId(),
    [ENTRA_OBJECT_ID_FIELD]: entraObjectId,
    // Throws a TypeError for anything but an internal ID, as text
    [ORGANISATION_FIELD]: idFromText(organisationId),
    ...createdAndUpdatedAttributes({ userId, now })
  }

  try {
    await people(db).insertOne(document)
  } catch (error) {
    if (isDuplicateKeyOn(error, ENTRA_OBJECT_ID_FIELD)) {
      return { added: false }
    }
    throw error
  }

  return {
    added: true,
    person: toPerson(onlyShownFields(document, SHOWN_FIELDS))
  }
}
