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

const TEXT_FIELDS = Object.freeze(['name', 'description'])
const ORGANISATION_FIELD = 'organisationId'
const MAX_DELIVERY_GROUPS_READ_AT_ONCE = 100

const SHOWN_FIELDS = shownFieldsProjection([
  ...TEXT_FIELDS,
  ORGANISATION_FIELD,
  ...SHOWN_SYSTEM_FIELDS
])

function deliveryGroups(db) {
  return db.collection(collectionNames.deliveryGroups)
}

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

export async function listDeliveryGroups(db, { skip, limit }) {
  const { total, documents } = await readPageByName(deliveryGroups(db), {
    field: 'name',
    projection: SHOWN_FIELDS,
    skip,
    limit
  })

  return { total, deliveryGroups: documents.map(toDeliveryGroup) }
}

export async function findDeliveryGroup(db, id, { forChange = false } = {}) {
  const options = forChange ? primaryQueryOptions : queryOptions
  const document = await deliveryGroups(db).findOne(
    { _id: idFromText(id) },
    options({ projection: SHOWN_FIELDS })
  )

  return document && toDeliveryGroup(document)
}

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
