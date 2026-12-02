import { idToText } from '#/repositories/ids.js'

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
