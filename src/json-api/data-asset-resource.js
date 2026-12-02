import {
  shownAssignments,
  shownCustodians,
  shownRelationships
} from '#/domain/permissions.js'
import {
  assignmentResource,
  custodianResource,
  distributionResource,
  itemTypes,
  relationshipResource
} from '#/json-api/data-asset-items.js'
import { shownAttributes, systemMeta } from '#/json-api/resources.js'
import { businessDateToText } from '#/repositories/business-dates.js'

// A data asset as a JSON:API resource (API, sections 4.1 and 4.2): its
// attributes, its links to other records and reference values as
// relationships, and its system attributes in `meta`. What it shows
// depends on who reads it (A4): only its managers get the approver and
// previous, future and withdrawn assignments and custodianships, and only
// they get relationships to data assets the user can't see (A3).

const DATA_ASSETS = 'dataAssets'
const PEOPLE = 'people'
const ADDRESS = '/v1/data-assets'

const TEXT_ATTRIBUTES = Object.freeze([
  'titleName',
  'description',
  'accessRightsDescription',
  'provenanceDescription',
  'spatialCoverageDescription',
  'versionNumber',
  'reviewFrequencyMonthQuantity'
])

const DATE_ATTRIBUTES = Object.freeze([
  'creationDate',
  'acceptanceDate',
  'modificationDate',
  'validFromDate',
  'validToDate',
  'metadataDate',
  'coverageStartDate',
  'coverageEndDate',
  'lastReviewedDate',
  'nextReviewDate',
  'deletionDate'
])

// Each to-one relationship: its name, the field that holds the linked code
// or ID, and the linked resource's type
const TO_ONE_LINKS = Object.freeze([
  ['organisation', 'organisationId', 'organisations'],
  ['publicationState', 'publicationStateCode', 'publicationStates'],
  ['dataAssetType', 'dataAssetTypeCode', 'dataAssetTypes'],
  ['domain', 'domainCode', 'domains'],
  ['lifecycleState', 'lifecycleStateCode', 'dataAssetLifecycleStates'],
  ['updateFrequency', 'updateFrequencyCode', 'updateFrequencies'],
  ['creator', 'creatorPersonId', PEOPLE],
  ['lastReviewedBy', 'lastReviewedByPersonId', PEOPLE],
  ['deliveryGroup', 'deliveryGroupId', 'deliveryGroups'],
  ['informationAsset', 'informationAssetId', 'informationAssets']
])

// What a data asset in a list shows (API, section 4.4): a summary
const SUMMARY_ATTRIBUTES = Object.freeze([
  'titleName',
  'description',
  'modificationDate',
  'metadataDate',
  'nextReviewDate'
])
const SUMMARY_LINK_NAMES = Object.freeze([
  'dataAssetType',
  'domain',
  'organisation',
  'deliveryGroup',
  'publicationState'
])
const SUMMARY_LINKS = Object.freeze(
  TO_ONE_LINKS.filter(([name]) => SUMMARY_LINK_NAMES.includes(name))
)

// Only for people who manage the data asset (A4)
const APPROVER_LINK = Object.freeze([
  'approvedBy',
  'approvedByPersonId',
  PEOPLE
])

// Each to-many relationship to codes or records
const TO_MANY_LINKS = Object.freeze([
  ['categories', 'categoryCodes', 'categories'],
  ['keywords', 'keywordIds', 'keywords'],
  ['jurisdictions', 'jurisdictionCodes', 'jurisdictions']
])

/**
 * A data asset's own address.
 * @param {string} identifier
 * @returns {string}
 */
export function dataAssetAddress(identifier) {
  return `${ADDRESS}/${identifier}`
}

function attributesOf(dataAsset) {
  const shown = (names) => names.filter((name) => dataAsset[name] !== undefined)

  return {
    ...Object.fromEntries(
      shown(TEXT_ATTRIBUTES).map((name) => [name, dataAsset[name]])
    ),
    ...Object.fromEntries(
      shown(DATE_ATTRIBUTES).map((name) => [
        name,
        businessDateToText(dataAsset[name])
      ])
    )
  }
}

function toOneLinks(dataAsset, links) {
  return Object.fromEntries(
    links
      .filter(([, field]) => dataAsset[field] !== undefined)
      .map(([name, field, type]) => [
        name,
        { data: { type, id: dataAsset[field] } }
      ])
  )
}

function toManyLink(type, ids) {
  return { data: ids.map((id) => ({ type, id })) }
}

function itemLinks(type, items) {
  return toManyLink(
    type,
    items.map(({ id }) => id)
  )
}

/**
 * The embedded items the user is shown, as `shownAssignments`,
 * `shownCustodians` and `shownRelationships` decide. Without
 * `visibleIdentifiers`, relationships aren't shown at all.
 * @param {object} dataAsset
 * @param {{ manages: boolean, today: Date, visibleIdentifiers?: ReadonlySet<string> }} view
 * @returns {{ distributions: object[], governanceAssignments: object[], custodians: object[], relationships: object[] }}
 */
export function shownItems(dataAsset, view) {
  return {
    distributions: dataAsset.distributions ?? [],
    governanceAssignments: shownAssignments(dataAsset, view),
    custodians: shownCustodians(dataAsset, view),
    relationships: view.visibleIdentifiers
      ? shownRelationships(dataAsset, {
          manages: view.manages,
          visibleIdentifiers: view.visibleIdentifiers
        })
      : []
  }
}

function relationshipsOf(dataAsset, view) {
  const items = shownItems(dataAsset, view)
  const lists = [
    ...TO_MANY_LINKS.map(([name, field, type]) => [
      name,
      toManyLink(type, dataAsset[field] ?? [])
    ]),
    ['distributions', itemLinks(itemTypes.distributions, items.distributions)],
    [
      'governanceAssignments',
      itemLinks(itemTypes.governanceAssignments, items.governanceAssignments)
    ],
    ['custodians', itemLinks(itemTypes.custodians, items.custodians)],
    [
      'dataAssetRelationships',
      itemLinks(itemTypes.relationships, items.relationships)
    ]
  ]

  return {
    ...toOneLinks(dataAsset, TO_ONE_LINKS),
    ...(view.manages && toOneLinks(dataAsset, [APPROVER_LINK])),
    ...Object.fromEntries(lists.filter(([, link]) => link.data.length > 0))
  }
}

/**
 * A data asset as a JSON:API resource, for this user. A value it doesn't
 * have is left out, and so is an empty list.
 * @param {object} dataAsset as the data assets repository gives it
 * @param {object} view
 * @param {boolean} view.manages whether the user manages it
 * @param {Date} view.today the date in London
 * @param {ReadonlySet<string>} [view.visibleIdentifiers] the identifiers of
 *   its related data assets the user can see. Without it, its
 *   relationships aren't shown, as for a related data asset in `included`
 * @param {object} [view.permissions] its `meta.permissions` (A5)
 * @returns {object}
 */
export function dataAssetResource(dataAsset, view) {
  return {
    type: DATA_ASSETS,
    id: dataAsset.identifier,
    attributes: attributesOf(dataAsset),
    relationships: relationshipsOf(dataAsset, view),
    links: { self: dataAssetAddress(dataAsset.identifier) },
    meta: {
      ...systemMeta(dataAsset),
      ...(view.permissions && { permissions: view.permissions })
    }
  }
}

/**
 * A data asset in a list, as a JSON:API resource: its summary, as JSON:API
 * allows when no `fields` parameter is sent (API, section 4.4). Every
 * summary has the same 5 relationships, with `data: null` for a link with
 * no value, so the UI never has to ask which are there. A list carries no
 * `meta.permissions`, which the OpenAPI document allows.
 * @param {object} dataAsset as the data asset searches repository gives it
 * @returns {object}
 */
export function dataAssetSummaryResource(dataAsset) {
  return {
    type: DATA_ASSETS,
    id: dataAsset.identifier,
    attributes: shownAttributes(attributesOf(dataAsset), SUMMARY_ATTRIBUTES),
    relationships: Object.fromEntries(
      SUMMARY_LINKS.map(([name, field, type]) => [
        name,
        {
          data:
            dataAsset[field] === undefined
              ? null
              : { type, id: dataAsset[field] }
        }
      ])
    ),
    links: { self: dataAssetAddress(dataAsset.identifier) },
    meta: systemMeta(dataAsset)
  }
}

/**
 * The embedded items the user is shown, as JSON:API resources, for
 * `included`.
 * @param {ReturnType<typeof shownItems>} items
 * @returns {{ distributions: object[], governanceAssignments: object[], custodians: object[], relationships: object[] }}
 */
export function itemResources(items) {
  return {
    distributions: items.distributions.map(distributionResource),
    governanceAssignments: items.governanceAssignments.map(assignmentResource),
    custodians: items.custodians.map(custodianResource),
    relationships: items.relationships.map(relationshipResource)
  }
}
