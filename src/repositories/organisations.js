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

const TEXT_FIELDS = Object.freeze([
  'name',
  'abbreviatedName',
  'description',
  'websiteReference',
  'organisationTypeCode'
])
const PARENT_FIELD = 'parentOrganisationId'
const ONE_DOCUMENT = 1
const MAX_ORGANISATIONS_READ_AT_ONCE = 100

const SHOWN_FIELDS = shownFieldsProjection([
  ...TEXT_FIELDS,
  PARENT_FIELD,
  ...SHOWN_SYSTEM_FIELDS
])

function organisations(db) {
  return db.collection(collectionNames.organisations)
}

function toOrganisation({ _id, parentOrganisationId, ...fields }) {
  return {
    id: idToText(_id),
    ...fields,
    ...(parentOrganisationId && {
      parentOrganisationId: idToText(parentOrganisationId)
    })
  }
}

function toShownOrganisation(document) {
  return toOrganisation(onlyShownFields(document, SHOWN_FIELDS))
}

function isText(value) {
  return typeof value === 'string'
}

function isOrganisationId(value) {
  return isText(value) && LOWER_CASE_UUID_PATTERN.test(value)
}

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

export class HierarchyTooLargeError extends Error {
  get name() {
    return 'HierarchyTooLargeError'
  }

  get code() {
    return 'ERR_HIERARCHY_TOO_LARGE'
  }
}

export async function listOrganisations(db, { skip, limit }) {
  const { total, documents } = await readPageByName(organisations(db), {
    field: 'name',
    projection: SHOWN_FIELDS,
    skip,
    limit
  })

  return { total, organisations: documents.map(toOrganisation) }
}

export async function findOrganisation(db, id, { forChange = false } = {}) {
  const options = forChange ? primaryQueryOptions : queryOptions
  const document = await organisations(db).findOne(
    { _id: idFromText(id) },
    options({ projection: SHOWN_FIELDS })
  )

  return document && toOrganisation(document)
}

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

export async function organisationExists(db, id) {
  const count = await organisations(db).countDocuments(
    { _id: idFromText(id) },
    queryOptions({ limit: ONE_DOCUMENT })
  )
  return count > 0
}

export async function isNameInUse(db, name, { exceptId, session }) {
  assertName(name)

  const count = await organisations(db).countDocuments(
    { name, _id: { $ne: idFromText(exceptId) } },
    caseInsensitiveQueryOptions({ limit: ONE_DOCUMENT, session })
  )
  return count > 0
}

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
