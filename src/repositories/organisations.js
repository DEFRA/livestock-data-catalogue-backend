import { LOWER_CASE_UUID_PATTERN } from '#/common/constants/patterns.js'
import { MAX_ORGANISATIONS_IN_HIERARCHY } from '#/common/constants/limits.js'
import { collectionNames } from '#/database/collection-names.js'
import { isRemovableMember } from '#/domain/organisations.js'
import { isDuplicateKeyOn } from '#/repositories/duplicate-keys.js'
import { idFromText, idToText, newId } from '#/repositories/ids.js'
import { readPageByName } from '#/repositories/pages.js'
import {
  caseInsensitiveQueryOptions,
  primaryQueryOptions,
  queryOptions
} from '#/repositories/query-options.js'
import {
  SHOWN_SYSTEM_FIELDS,
  onlyShownFields,
  shownFieldsProjection
} from '#/repositories/shown-fields.js'
import {
  createdAndUpdatedAttributes,
  updateAtRevision
} from '#/repositories/system-attributes.js'

// Organisations link to their parent, and data assets, people and delivery
// groups link to them, by internal ID, so a rename is one update and every
// link survives it (ADR 0002). Names are unique ignoring case, which the
// unique index enforces, so 2 saves at the same moment can't both win.

const TEXT_FIELDS = Object.freeze([
  'name',
  'abbreviatedName',
  'description',
  'websiteReference',
  'organisationTypeCode'
])
const PARENT_FIELD = 'parentOrganisationId'
const ONE_DOCUMENT = 1
// A page holds at most 100 records, each with one organisation
const MAX_ORGANISATIONS_READ_AT_ONCE = 100

// What the API shows: never who created or changed it
const SHOWN_FIELDS = shownFieldsProjection([
  ...TEXT_FIELDS,
  PARENT_FIELD,
  ...SHOWN_SYSTEM_FIELDS
])

function organisations(db) {
  return db.collection(collectionNames.organisations)
}

// An organisation as the routes and rules use it: IDs as text, and only
// the fields it has
function toOrganisation({ _id, parentOrganisationId, ...fields }) {
  return {
    id: idToText(_id),
    ...fields,
    ...(parentOrganisationId && {
      parentOrganisationId: idToText(parentOrganisationId)
    })
  }
}

// Only the fields the API shows (`onlyShownFields`). Who created or changed
// it is in the record, but never shown or logged
function toShownOrganisation(document) {
  return toOrganisation(onlyShownFields(document, SHOWN_FIELDS))
}

function isText(value) {
  return typeof value === 'string'
}

function isOrganisationId(value) {
  return isText(value) && LOWER_CASE_UUID_PATTERN.test(value)
}

// Routes validate what users send, but the fields are checked here too, so
// only an organisation's own fields, as text, and a parent's internal ID
// can reach the database: never a query operator or another field
function toStoredFields(fields) {
  return Object.fromEntries(
    Object.entries(fields).map(([name, value]) => {
      if (name === PARENT_FIELD && isOrganisationId(value)) {
        return [name, idFromText(value)]
      }
      if (TEXT_FIELDS.includes(name) && isText(value)) {
        return [name, value]
      }
      throw new TypeError(
        "An organisation's fields are text, and its parent an internal ID"
      )
    })
  )
}

function assertRemovable(fieldNames) {
  if (!fieldNames.every(isRemovableMember)) {
    throw new TypeError("Only an organisation's optional fields can be removed")
  }
}

function assertName(name) {
  if (!isText(name)) {
    throw new TypeError("An organisation's name is text")
  }
}

/**
 * Thrown when the hierarchy has more organisations than the check reads at
 * once. Its name and code say what happened in the logs, which never hold
 * an error's message.
 */
export class HierarchyTooLargeError extends Error {
  get name() {
    return 'HierarchyTooLargeError'
  }

  get code() {
    return 'ERR_HIERARCHY_TOO_LARGE'
  }
}

/**
 * A page of organisations, by name A to Z ignoring case, which the unique
 * name index serves, and how many there are. A page past the last is read
 * as empty, without asking MongoDB to skip past every organisation.
 * @param {import('mongodb').Db} db
 * @param {{ skip: number, limit: number }} page
 * @returns {Promise<{ total: number, organisations: object[] }>}
 */
export async function listOrganisations(db, { skip, limit }) {
  const { total, documents } = await readPageByName(organisations(db), {
    field: 'name',
    projection: SHOWN_FIELDS,
    skip,
    limit
  })

  return { total, organisations: documents.map(toOrganisation) }
}

/**
 * One organisation, or `null` if there's none with this ID.
 * @param {import('mongodb').Db} db
 * @param {string} id its internal ID, as lower-case UUID text
 * @param {{ forChange?: boolean }} [options] `forChange` reads it from the
 *   primary, for a change to check its revision against
 * @returns {Promise<object | null>}
 */
export async function findOrganisation(db, id, { forChange = false } = {}) {
  const options = forChange ? primaryQueryOptions : queryOptions
  const document = await organisations(db).findOne(
    { _id: idFromText(id) },
    options({ projection: SHOWN_FIELDS })
  )

  return document && toOrganisation(document)
}

/**
 * The organisations with these IDs, such as the organisations of a page of
 * people, in no particular order. An ID that names none is left out.
 * @param {import('mongodb').Db} db
 * @param {string[]} ids internal IDs, as lower-case UUID text, at most 100
 * @returns {Promise<object[]>}
 */
export async function findOrganisations(db, ids) {
  if (!Array.isArray(ids) || ids.length > MAX_ORGANISATIONS_READ_AT_ONCE) {
    throw new TypeError(
      `At most ${MAX_ORGANISATIONS_READ_AT_ONCE} organisations are read at once`
    )
  }

  const uniqueIds = [...new Set(ids)]
  if (uniqueIds.length === 0) {
    return []
  }

  const documents = await organisations(db)
    .find(
      { _id: { $in: uniqueIds.map(idFromText) } },
      queryOptions({ projection: SHOWN_FIELDS, limit: uniqueIds.length })
    )
    .toArray()

  return documents.map(toOrganisation)
}

/**
 * Whether an organisation with this ID exists.
 * @param {import('mongodb').Db} db
 * @param {string} id its internal ID, as lower-case UUID text
 * @returns {Promise<boolean>}
 */
export async function organisationExists(db, id) {
  const count = await organisations(db).countDocuments(
    { _id: idFromText(id) },
    queryOptions({ limit: ONE_DOCUMENT })
  )
  return count > 0
}

/**
 * Whether another organisation has this name, ignoring case.
 * @param {import('mongodb').Db} db
 * @param {string} name
 * @param {{ exceptId: string, session?: import('mongodb').ClientSession }} options
 *   the organisation being renamed, which may keep its own name
 * @returns {Promise<boolean>}
 */
export async function isNameInUse(db, name, { exceptId, session }) {
  assertName(name)

  const count = await organisations(db).countDocuments(
    { name, _id: { $ne: idFromText(exceptId) } },
    caseInsensitiveQueryOptions({ limit: ONE_DOCUMENT, session })
  )
  return count > 0
}

/**
 * Every organisation's parent, by ID, for the hierarchy check (S01). It
 * reads only each organisation's ID and parent. A hierarchy too large to
 * read whole throws, so a cycle can never be missed.
 * @param {import('mongodb').Db} db
 * @param {{ session?: import('mongodb').ClientSession }} [options]
 * @returns {Promise<Map<string, string | undefined>>}
 */
export async function readHierarchy(db, { session } = {}) {
  const documents = await organisations(db)
    .find(
      {},
      queryOptions({
        projection: { _id: 1, [PARENT_FIELD]: 1 },
        limit: MAX_ORGANISATIONS_IN_HIERARCHY + ONE_DOCUMENT,
        session
      })
    )
    .toArray()

  if (documents.length > MAX_ORGANISATIONS_IN_HIERARCHY) {
    throw new HierarchyTooLargeError(
      `The organisation hierarchy has more than ${MAX_ORGANISATIONS_IN_HIERARCHY} organisations, so it can't be checked`
    )
  }

  return new Map(
    documents.map(({ _id, parentOrganisationId }) => [
      idToText(_id),
      parentOrganisationId && idToText(parentOrganisationId)
    ])
  )
}

/**
 * Adds an organisation, unless its name is in use, ignoring case. Any other
 * failure is thrown.
 * @param {import('mongodb').Db} db
 * @param {Record<string, string>} fields its name, organisation type code
 *   and any other fields, with the parent's internal ID as text
 * @param {{ userId: string, now: Date }} change who adds it, and when
 * @returns {Promise<{ added: true, organisation: object } | { added: false }>}
 */
export async function addOrganisation(db, fields, { userId, now }) {
  assertName(fields.name)

  const document = {
    _id: newId(),
    ...toStoredFields(fields),
    ...createdAndUpdatedAttributes({ userId, now })
  }

  try {
    await organisations(db).insertOne(document)
  } catch (error) {
    if (isDuplicateKeyOn(error, 'name')) {
      return { added: false }
    }
    throw error
  }

  return { added: true, organisation: toShownOrganisation(document) }
}

/**
 * Changes an organisation, only if it's still at the revision the user last
 * read, and records who changed it and when. The outcome says whether it
 * was updated, not found, or changed by someone else first. A new name
 * that's in use, ignoring case, throws MongoDB's duplicate key error
 * (`isDuplicateKeyOn(error, 'name')`): in a transaction, it must abort the transaction, so
 * the caller turns it into 409 NAME_IN_USE once the transaction is over.
 * Any other failure is thrown too.
 * @param {import('mongodb').Db} db
 * @param {object} change
 * @param {string} change.id its internal ID, as text
 * @param {number} change.revision the revision the user last read
 * @param {Record<string, string>} change.set the fields to give new values,
 *   with the parent's internal ID as text
 * @param {string[]} change.unset the optional fields to remove
 * @param {string} change.userId the user's Entra Object ID
 * @param {Date} change.now
 * @param {import('mongodb').ClientSession} [change.session]
 * @returns {Promise<{ outcome: string, organisation?: object }>}
 */
export async function changeOrganisation(
  db,
  { id, revision, set, unset, userId, now, session }
) {
  assertRemovable(unset)

  const update = {
    $set: toStoredFields(set),
    ...(unset.length > 0 && {
      $unset: Object.fromEntries(unset.map((name) => [name, '']))
    })
  }

  const { outcome, document } = await updateAtRevision(organisations(db), {
    id: idFromText(id),
    revision,
    update,
    userId,
    now,
    session
  })

  return document
    ? { outcome, organisation: toShownOrganisation(document) }
    : { outcome }
}
