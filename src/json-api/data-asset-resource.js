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

const APPROVER_LINK = Object.freeze([
  'approvedBy',
  'approvedByPersonId',
  PEOPLE
])

const TO_MANY_LINKS = Object.freeze([
  ['categories', 'categoryCodes', 'categories'],
  ['keywords', 'keywordIds', 'keywords'],
  ['jurisdictions', 'jurisdictionCodes', 'jurisdictions']
])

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

export function itemResources(items) {
  return {
    distributions: items.distributions.map(distributionResource),
    governanceAssignments: items.governanceAssignments.map(assignmentResource),
    custodians: items.custodians.map(custodianResource),
    relationships: items.relationships.map(relationshipResource)
  }
}
