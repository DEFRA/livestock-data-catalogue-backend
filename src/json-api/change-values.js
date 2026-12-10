import { collectionNames } from '#/database/collection-names.js'
import { RELATIONSHIPS } from '#/domain/data-asset-relationships.js'
import { DISTRIBUTIONS } from '#/domain/distributions.js'
import { ASSIGNMENTS, CUSTODIANS } from '#/domain/governance.js'
import { madeByRoles } from '#/reference-data/internal-codes.js'
import { businessDateToText } from '#/repositories/business-dates.js'

// How a change history entry is shown (A9): its stored codes and internal
// IDs turned into names, its dates as YYYY-MM-DD, and each list item as
// the history page names it. Entries hold full values, never a person's
// name (data model, section 3.11), so the names are read when the history
// is shown: a `names` object gives them, and `namesNeededBy` works out
// which to read by showing the entries with one that only notes what's
// asked, so the two can never disagree.

/** What's shown for a name that can't be read. */
export const NAME_NOT_AVAILABLE = 'Name not available'

// Who made a change the service made itself (`madeByRoleCode` SYSTEM): no
// one, so there is no name to read and no one to look up in Microsoft
// Entra ID, however the entry's user ID looks. `notApplicable` is only for
// the change history (`meta.madeByDirectoryStatus`), not a status the
// directory client gives, so it's defined here, not with those
const MADE_BY_DIRECTORY_STATUS_NOT_APPLICABLE = 'notApplicable'
const MADE_BY_THE_SERVICE = Object.freeze({
  name: null,
  status: MADE_BY_DIRECTORY_STATUS_NOT_APPLICABLE
})

/** The code lists held in code, which `names.reference` also answers. */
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

// How each member's stored value is shown, by its API name, on a data asset
// or a distribution. Any other value is shown as stored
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

// ", from 2026-01-01", or ", from 2026-01-01 to 2026-03-31"
function periodText({ effectiveFromDate, effectiveToDate }) {
  const from = `, from ${businessDateToText(effectiveFromDate)}`
  return effectiveToDate
    ? `${from} to ${businessDateToText(effectiveToDate)}`
    : from
}

function storedItemName({ itemName }) {
  return itemName ?? NAME_NOT_AVAILABLE
}

// How each list's items are named on the history page: a category's or
// jurisdiction's name, a keyword's or distribution's name as saved, a
// person's or organisation's name with the role and dates, and a
// relationship's type and target
const ITEM_NAMES = Object.freeze({
  categories: (item, names) => names.reference(c.categories, item.code),
  jurisdictions: (item, names) => names.reference(c.jurisdictions, item.code),
  keywords: storedItemName,
  [DISTRIBUTIONS]: storedItemName,
  [ASSIGNMENTS]: (item, names) =>
    `${names.reference(c.dataAssetGovernanceRoles, item.governanceRoleCode)} ${names.person(item.personId)}${periodText(item)}`,
  [CUSTODIANS]: (item, names) =>
    `Data Custodian ${names.record(c.organisations, item.organisationId)}${periodText(item)}`,
  [RELATIONSHIPS]: (item, names) =>
    `${names.reference(codeListNames.relationshipTypes, item.relationshipTypeCode)} ${item.targetResourceIdentifier}`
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

/**
 * @typedef {object} ChangeNames
 * @property {(listName: string, code: string) => string} reference a
 *   reference value's name, from its list's collection or code list
 * @property {(collectionName: string, id: string) => string} record an
 *   organisation's, information asset's, delivery group's or data
 *   service's name
 * @property {(personId: string) => string} person a registered person's
 *   name, from Microsoft Entra ID
 * @property {(entraObjectId: string) => { name: string | null, status: string }} user
 *   the name of whoever made the change, and whether it could be read
 */

/**
 * A change history entry's values as the history page shows them (A9).
 * @param {{ attributeChanges: object[], itemChanges: object[], madeByRoleCode?: string, systemCreatedByUserId: string }} entry
 *   as stored, with internal IDs as text
 * @param {ChangeNames} names
 * @returns {{ attributeChanges: object[], itemChanges: object[], madeBy: { name: string | null, status: string } }}
 */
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

/**
 * The names these entries need, to show them: the codes of each reference
 * list, the internal IDs of each collection's records, the registered
 * people's internal IDs, and who made each change, by Entra Object ID.
 * @param {object[]} entries as `shownChange` takes them
 * @returns {{ references: Map<string, Set<string>>, records: Map<string, Set<string>>, personIds: Set<string>, entraObjectIds: Set<string> }}
 */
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
