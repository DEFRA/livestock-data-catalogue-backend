import { collectionNames } from '#/database/collection-names.js'
import { isRemovableMember } from '#/domain/delivery-groups.js'
import { isDuplicateKeyOn } from '#/repositories/duplicate-keys.js'
import { idFromText, idToText, newId } from '#/repositories/ids.js'
import { readPageByName } from '#/repositories/pages.js'
import {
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

// Data assets link to a delivery group, and a delivery group to its
// organisation, by internal ID, so a rename is one update and every link
// survives it (ADR 0002). Names are unique ignoring case, across every
// organisation, which the unique index enforces, so 2 saves at the same
// moment can't both win.

// The fields a change can set: a delivery group's organisation never
// changes (S04)
const TEXT_FIELDS = Object.freeze(['name', 'description'])
const ORGANISATION_FIELD = 'organisationId'
// A page holds at most 100 records, each with one delivery group
const MAX_DELIVERY_GROUPS_READ_AT_ONCE = 100

// What the API shows: never who created or changed it
const SHOWN_FIELDS = shownFieldsProjection([
  ...TEXT_FIELDS,
  ORGANISATION_FIELD,
  ...SHOWN_SYSTEM_FIELDS
])

function deliveryGroups(db) {
  return db.collection(collectionNames.deliveryGroups)
}

// A delivery group as the routes and rules use it: IDs as text, and only
// the fields it has
function toDeliveryGroup({ _id, organisationId, ...fields }) {
  return {
    id: idToText(_id),
    ...fields,
    organisationId: idToText(organisationId)
  }
}

function toShownDeliveryGroup(document) {
  return toDeliveryGroup(onlyShownFields(document, SHOWN_FIELDS))
}

function isText(value) {
  return typeof value === 'string'
}

// Routes validate what users send, but the fields are checked here too, so
// only a delivery group's own text can reach the database: never a query
// operator, another field or a new organisation
function toStoredText(fields) {
  return Object.fromEntries(
    Object.entries(fields).map(([name, value]) => {
      if (TEXT_FIELDS.includes(name) && isText(value)) {
        return [name, value]
      }
      throw new TypeError("A delivery group's name and description are text")
    })
  )
}

function assertRemovable(fieldNames) {
  if (!fieldNames.every(isRemovableMember)) {
    throw new TypeError("Only a delivery group's description can be removed")
  }
}

/**
 * A page of delivery groups, by name A to Z ignoring case, which the unique
 * name index serves, and how many there are.
 * @param {import('mongodb').Db} db
 * @param {{ skip: number, limit: number }} page
 * @returns {Promise<{ total: number, deliveryGroups: object[] }>}
 */
export async function listDeliveryGroups(db, { skip, limit }) {
  const { total, documents } = await readPageByName(deliveryGroups(db), {
    field: 'name',
    projection: SHOWN_FIELDS,
    skip,
    limit
  })

  return { total, deliveryGroups: documents.map(toDeliveryGroup) }
}

/**
 * One delivery group, or `null` if there's none with this ID.
 * @param {import('mongodb').Db} db
 * @param {string} id its internal ID, as lower-case UUID text
 * @param {{ forChange?: boolean }} [options] `forChange` reads it from the
 *   primary, for a change to check its revision against
 * @returns {Promise<object | null>}
 */
export async function findDeliveryGroup(db, id, { forChange = false } = {}) {
  const options = forChange ? primaryQueryOptions : queryOptions
  const document = await deliveryGroups(db).findOne(
    { _id: idFromText(id) },
    options({ projection: SHOWN_FIELDS })
  )

  return document && toDeliveryGroup(document)
}

/**
 * The delivery groups with these IDs, such as those of a page of data
 * assets, in no particular order. An ID that names none is left out.
 * @param {import('mongodb').Db} db
 * @param {string[]} ids internal IDs, as lower-case UUID text, at most 100
 * @returns {Promise<object[]>}
 */
export async function findDeliveryGroups(db, ids) {
  if (!Array.isArray(ids) || ids.length > MAX_DELIVERY_GROUPS_READ_AT_ONCE) {
    throw new TypeError(
      `At most ${MAX_DELIVERY_GROUPS_READ_AT_ONCE} delivery groups are read at once`
    )
  }

  const uniqueIds = [...new Set(ids)]
  if (uniqueIds.length === 0) {
    return []
  }

  const documents = await deliveryGroups(db)
    .find(
      { _id: { $in: uniqueIds.map(idFromText) } },
      queryOptions({ projection: SHOWN_FIELDS, limit: uniqueIds.length })
    )
    .toArray()

  return documents.map(toDeliveryGroup)
}

/**
 * Adds a delivery group to an organisation, unless its name is in use,
 * ignoring case. The caller checks the organisation exists. Any other
 * failure is thrown.
 * @param {import('mongodb').Db} db
 * @param {{ name: string, description?: string, organisationId: string }} fields
 *   with the organisation's internal ID as text
 * @param {{ userId: string, now: Date }} change who adds it, and when
 * @returns {Promise<{ added: true, deliveryGroup: object } | { added: false }>}
 */
export async function addDeliveryGroup(
  db,
  { organisationId, ...textFields },
  { userId, now }
) {
  if (!isText(textFields.name)) {
    throw new TypeError("A delivery group's name is text")
  }

  const document = {
    _id: newId(),
    ...toStoredText(textFields),
    // Throws a TypeError for anything but an internal ID, as text
    organisationId: idFromText(organisationId),
    ...createdAndUpdatedAttributes({ userId, now })
  }

  try {
    await deliveryGroups(db).insertOne(document)
  } catch (error) {
    if (isDuplicateKeyOn(error, 'name')) {
      return { added: false }
    }
    throw error
  }

  return { added: true, deliveryGroup: toShownDeliveryGroup(document) }
}

/**
 * Renames a delivery group or changes its description, only if it's still
 * at the revision the user last read, and records who changed it and when.
 * Its organisation never changes. The outcome says whether it was updated,
 * not found, or changed by someone else first. A new name that's in use,
 * ignoring case, throws MongoDB's duplicate key error
 * (`isDuplicateKeyOn(error, 'name')`), which the route turns into 409
 * NAME_IN_USE, as the organisations route does. Any other failure is
 * thrown too.
 * @param {import('mongodb').Db} db
 * @param {object} change
 * @param {string} change.id its internal ID, as text
 * @param {number} change.revision the revision the user last read
 * @param {{ name?: string, description?: string }} change.set the fields to
 *   give new values
 * @param {string[]} change.unset the optional fields to remove
 * @param {string} change.userId the user's Entra Object ID
 * @param {Date} change.now
 * @returns {Promise<{ outcome: string, deliveryGroup?: object }>}
 */
export async function changeDeliveryGroup(
  db,
  { id, revision, set, unset, userId, now }
) {
  assertRemovable(unset)

  const update = {
    $set: toStoredText(set),
    ...(unset.length > 0 && {
      $unset: Object.fromEntries(unset.map((name) => [name, '']))
    })
  }

  const { outcome, document } = await updateAtRevision(deliveryGroups(db), {
    id: idFromText(id),
    revision,
    update,
    userId,
    now
  })

  return document
    ? { outcome, deliveryGroup: toShownDeliveryGroup(document) }
    : { outcome }
}
