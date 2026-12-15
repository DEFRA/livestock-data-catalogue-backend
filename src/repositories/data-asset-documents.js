import { idFromText, idToText } from '#/repositories/ids.js'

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

const ITEM_LINKS = Object.freeze(['personId', 'organisationId'])

function itemLinkIds(change) {
  return Object.fromEntries(
    ITEM_LINKS.filter((name) => change[name] !== undefined).map((name) => [
      name,
      storedId(change[name])
    ])
  )
}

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
