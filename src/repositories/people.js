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

const ENTRA_OBJECT_ID_FIELD = 'entraObjectId'
const ORGANISATION_FIELD = 'organisationId'

const SHOWN_FIELDS = shownFieldsProjection([
  ENTRA_OBJECT_ID_FIELD,
  ORGANISATION_FIELD,
  ...SHOWN_SYSTEM_FIELDS
])
const ID_ONLY = Object.freeze({ _id: 1 })

const BY_ENTRA_OBJECT_ID = Object.freeze({
  [ENTRA_OBJECT_ID_FIELD]: sortOrder.ascending
})

export const MAX_SEARCHED_ENTRA_OBJECT_IDS = 5000

const MAX_PEOPLE_READ_AT_ONCE = 250

function people(db) {
  return db.collection(collectionNames.people)
}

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

export async function listPeople(db, page) {
  return readPage(db, {}, page)
}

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

export async function findPerson(db, id) {
  const document = await people(db).findOne(
    { _id: idFromText(id) },
    queryOptions({ projection: SHOWN_FIELDS })
  )

  return document && toPerson(document)
}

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

export async function findPersonIdByEntraObjectId(db, entraObjectId) {
  assertEntraObjectId(entraObjectId)

  const document = await people(db).findOne(
    { [ENTRA_OBJECT_ID_FIELD]: entraObjectId },
    primaryQueryOptions({ projection: ID_ONLY })
  )

  return document && idToText(document._id)
}

export async function addPerson(
  db,
  { entraObjectId, organisationId },
  { userId, now }
) {
  assertEntraObjectId(entraObjectId)

  const document = {
    _id: newId(),
    [ENTRA_OBJECT_ID_FIELD]: entraObjectId,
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
