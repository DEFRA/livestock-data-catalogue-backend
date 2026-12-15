import { collectionNames } from '#/database/collection-names.js'
import { RELATIONSHIPS } from '#/domain/data-asset-relationships.js'
import { DISTRIBUTIONS } from '#/domain/distributions.js'
import { ASSIGNMENTS, CUSTODIANS } from '#/domain/governance.js'
import { madeByRoles } from '#/reference-data/internal-codes.js'
import { businessDateToText } from '#/repositories/business-dates.js'

export const NAME_NOT_AVAILABLE = 'Name not available'

const MADE_BY_DIRECTORY_STATUS_NOT_APPLICABLE = 'notApplicable'
const MADE_BY_THE_SERVICE = Object.freeze({
  name: null,
  status: MADE_BY_DIRECTORY_STATUS_NOT_APPLICABLE
})

export const codeListNames = Object.freeze({
  updateFrequencies: 'updateFrequencies',
  relationshipTypes: 'relationshipTypes'
})

const c = collectionNames

function reference(listName) {
  return (value, names) => names.reference(listName, value)
}

function record(collectionName) {
  return (value, names) => names.record(collectionName, value)
}

function person(value, names) {
  return names.person(value)
}

const SHOWN_VALUES = Object.freeze({
  publicationState: reference(c.publicationStates),
  lifecycleState: reference(c.dataAssetLifecycleStates),
  dataAssetType: reference(c.dataAssetTypes),
  domain: reference(c.domains),
  updateFrequency: reference(codeListNames.updateFrequencies),
  distributionType: reference(c.distributionTypes),
  accessMethod: reference(c.accessMethods),
  distributionFormat: reference(c.distributionFormats),
  authenticationMethod: reference(c.authenticationMethods),
  licence: reference(c.licences),
  organisation: record(c.organisations),
  informationAsset: record(c.informationAssets),
  deliveryGroup: record(c.deliveryGroups),
  dataService: record(c.dataServices),
  creator: person,
  lastReviewedBy: person,
  approvedBy: person
})

function shownValue(attributeName, value, names) {
  if (value === null || value === undefined) {
    return null
  }
  if (value instanceof Date) {
    return businessDateToText(value)
  }

  const show = SHOWN_VALUES[attributeName]
  return show ? show(value, names) : value
}

function shownAttributeChange(
  { attributeName, previousValue, newValue },
  names
) {
  return {
    attributeName,
    previousValue: shownValue(attributeName, previousValue, names),
    newValue: shownValue(attributeName, newValue, names)
  }
}

function periodText({ effectiveFromDate, effectiveToDate }) {
  const from = `, from ${businessDateToText(effectiveFromDate)}`
  return effectiveToDate
    ? `${from} to ${businessDateToText(effectiveToDate)}`
    : from
}

function storedItemName({ itemName }) {
  return itemName ?? NAME_NOT_AVAILABLE
}

function assignmentName(item, names) {
  return `${names.reference(c.dataAssetGovernanceRoles, item.governanceRoleCode)} ${names.person(item.personId)}${periodText(item)}`
}

function custodianName(item, names) {
  return `Data Custodian ${names.record(c.organisations, item.organisationId)}${periodText(item)}`
}

function relationshipName(item, names) {
  return `${names.reference(codeListNames.relationshipTypes, item.relationshipTypeCode)} ${item.targetResourceIdentifier}`
}

const ITEM_NAMES = Object.freeze({
  categories: (item, names) => names.reference(c.categories, item.code),
  jurisdictions: (item, names) => names.reference(c.jurisdictions, item.code),
  keywords: storedItemName,
  [DISTRIBUTIONS]: storedItemName,
  [ASSIGNMENTS]: assignmentName,
  [CUSTODIANS]: custodianName,
  [RELATIONSHIPS]: relationshipName
})

function itemNameOf(item, names) {
  const name = ITEM_NAMES[item.memberName]
  return name ? name(item, names) : NAME_NOT_AVAILABLE
}

function shownItemChange(item, names) {
  return {
    memberName: item.memberName,
    changeKindCode: item.changeKindCode,
    itemName: itemNameOf(item, names),
    ...(item.attributeChanges && {
      attributeChanges: item.attributeChanges.map((change) =>
        shownAttributeChange(change, names)
      )
    })
  }
}

export function shownChange(entry, names) {
  return {
    attributeChanges: entry.attributeChanges.map((change) =>
      shownAttributeChange(change, names)
    ),
    itemChanges: entry.itemChanges.map((item) => shownItemChange(item, names)),
    madeBy:
      entry.madeByRoleCode === madeByRoles.system
        ? MADE_BY_THE_SERVICE
        : names.user(entry.systemCreatedByUserId)
  }
}

function addTo(map, key, value) {
  const values = map.get(key) ?? new Set()
  values.add(value)
  map.set(key, values)
}

export function namesNeededBy(entries) {
  const needs = {
    references: new Map(),
    records: new Map(),
    personIds: new Set(),
    entraObjectIds: new Set()
  }
  const noting = {
    reference: (listName, code) => {
      addTo(needs.references, listName, code)
      return code
    },
    record: (collectionName, id) => {
      addTo(needs.records, collectionName, id)
      return id
    },
    person: (personId) => {
      needs.personIds.add(personId)
      return personId
    },
    user: (entraObjectId) => {
      needs.entraObjectIds.add(entraObjectId)
      return { name: null, status: NAME_NOT_AVAILABLE }
    }
  }

  for (const entry of entries) {
    shownChange(entry, noting)
  }
  return needs
}
