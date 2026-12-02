import { idFromText, idToText } from '#/repositories/ids.js'

// A data asset as the routes and rules use it: internal IDs as text, each
// embedded item's `_id` as its `id`, and every other value as stored, such
// as business dates as Dates.

// Links to other records, by internal ID
const ID_FIELDS = Object.freeze([
  'organisationId',
  'creatorPersonId',
  'lastReviewedByPersonId',
  'approvedByPersonId',
  'deliveryGroupId',
  'informationAssetId'
])

function withItemId({ _id, ...item }) {
  return { id: idToText(_id), ...item }
}

function withOptionalId(item, name) {
  return item[name] === undefined ? {} : { [name]: idToText(item[name]) }
}

// How each list in a data asset is given to the routes
const LIST_CONVERTERS = Object.freeze({
  keywordIds: (ids) => ids.map(idToText),
  governanceAssignments: (items) =>
    items.map((item) => ({
      ...withItemId(item),
      personId: idToText(item.personId)
    })),
  custodians: (items) =>
    items.map((item) => ({
      ...withItemId(item),
      organisationId: idToText(item.organisationId)
    })),
  distributions: (items) =>
    items.map((item) => ({
      ...withItemId(item),
      ...withOptionalId(item, 'dataServiceId')
    })),
  relationships: (items) => items.map(withItemId)
})

function converted(name, value) {
  if (ID_FIELDS.includes(name)) {
    return idToText(value)
  }

  const convert = LIST_CONVERTERS[name]
  return convert ? convert(value) : value
}

/**
 * A data asset document as the routes and rules use it.
 * @param {{ _id: import('mongodb').UUID } & Record<string, unknown>} document
 * @returns {object}
 */
export function toDataAsset({ _id, ...fields }) {
  return {
    id: idToText(_id),
    ...Object.fromEntries(
      Object.entries(fields).map(([name, value]) => [
        name,
        converted(name, value)
      ])
    )
  }
}

// The members of a change history entry that link to a record by internal
// ID (rules, section 4; A9), including a distribution's data service
const ID_MEMBERS = new Set([
  'organisation',
  'creator',
  'lastReviewedBy',
  'approvedBy',
  'deliveryGroup',
  'informationAsset',
  'dataService'
])

function storedId(value) {
  return typeof value === 'string' ? idFromText(value) : value
}

/**
 * A data asset's fields as they're stored, from how the routes and rules
 * use them: internal IDs, including keywords', as BSON UUIDs, which throws
 * a TypeError for anything but an internal ID, as text.
 * @param {Record<string, unknown>} fields
 * @returns {Record<string, unknown>}
 */
export function toStoredFields(fields) {
  return Object.fromEntries(
    Object.entries(fields).map(([name, value]) => {
      if (ID_FIELDS.includes(name)) {
        return [name, idFromText(value)]
      }
      return [name, name === 'keywordIds' ? value.map(idFromText) : value]
    })
  )
}

function toStoredAttributeChange(change) {
  return ID_MEMBERS.has(change.attributeName)
    ? {
        ...change,
        previousValue: storedId(change.previousValue),
        newValue: storedId(change.newValue)
      }
    : change
}

// The records a list item links to by internal ID: an assignment's person
// and a custodianship's organisation
const ITEM_LINKS = Object.freeze(['personId', 'organisationId'])

function itemLinkIds(change) {
  return Object.fromEntries(
    ITEM_LINKS.filter((name) => change[name] !== undefined).map((name) => [
      name,
      storedId(change[name])
    ])
  )
}

/**
 * A change history entry as it's stored: linked records' internal IDs,
 * and each list item's and the person or organisation it links to, as
 * BSON UUIDs, also in a changed item's members.
 * @param {{ attributeChanges: object[], itemChanges: object[] }} entry
 * @returns {object}
 */
export function toStoredEntry({ attributeChanges, itemChanges, ...entry }) {
  return {
    ...entry,
    attributeChanges: attributeChanges.map(toStoredAttributeChange),
    itemChanges: itemChanges.map(({ itemId, ...change }) => ({
      ...change,
      ...(itemId !== undefined && { itemId: storedId(itemId) }),
      ...itemLinkIds(change),
      ...(change.attributeChanges && {
        attributeChanges: change.attributeChanges.map(toStoredAttributeChange)
      })
    }))
  }
}
