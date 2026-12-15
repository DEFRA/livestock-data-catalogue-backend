import Joi from 'joi'

import { directoryStatuses } from '#/clients/people-directory.js'
import { roles } from '#/common/constants/roles.js'
import { logSecurityEvent } from '#/common/helpers/logging/security-event.js'
import { collectionNames } from '#/database/collection-names.js'
import {
  dataAssetResource,
  itemResources,
  shownItems
} from '#/json-api/data-asset-resource.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'
import {
  dataServiceResource,
  informationAssetResource,
  keywordResource,
  personContactResource,
  personNameResource
} from '#/json-api/supporting-resources.js'
import { describePeople } from '#/plugins/people-directory.js'
import { findDeliveryGroup } from '#/repositories/delivery-groups.js'
import { findOrganisations } from '#/repositories/organisations.js'
import { findPeople } from '#/repositories/people.js'
import { findSupportingRecords } from '#/repositories/supporting-records.js'
import { deliveryGroupResource } from '#/routes/v1/delivery-groups.js'
import { organisationResource } from '#/routes/v1/organisations.js'
import { personResource } from '#/routes/v1/people.js'

const APPROVED_BY = 'approvedBy'
const INCLUDE = 'include'
const MAX_INCLUDE_LENGTH = 400

const DISTRIBUTIONS = 'distributions'
const ASSIGNMENTS = 'governanceAssignments'
const CUSTODIANS = 'custodians'
const RELATIONSHIPS = 'relationships'

function addId(ids, id) {
  if (id !== undefined) {
    ids.add(id)
  }
}

function addEach(ids, items, field) {
  for (const item of items) {
    addId(ids, item[field])
  }
}

function includeItems(kind) {
  return (needs) => needs.itemKinds.add(kind)
}

function includeApprovedBy(needs, { dataAsset }) {
  addId(needs.personIds, dataAsset.approvedByPersonId)
}

const INCLUDERS = Object.freeze({
  organisation: (needs, { dataAsset }) =>
    addId(needs.organisationIds, dataAsset.organisationId),
  deliveryGroup: (needs, { dataAsset }) =>
    addId(needs.deliveryGroupIds, dataAsset.deliveryGroupId),
  informationAsset: (needs, { dataAsset }) =>
    addId(needs.informationAssetIds, dataAsset.informationAssetId),
  creator: (needs, { dataAsset }) =>
    addId(needs.personIds, dataAsset.creatorPersonId),
  lastReviewedBy: (needs, { dataAsset }) =>
    addId(needs.personIds, dataAsset.lastReviewedByPersonId),
  [APPROVED_BY]: includeApprovedBy,
  keywords: (needs, { dataAsset }) => {
    for (const id of dataAsset.keywordIds ?? []) {
      needs.keywordIds.add(id)
    }
  },
  [DISTRIBUTIONS]: includeItems(DISTRIBUTIONS),
  'distributions.dataService': (needs, { items }) => {
    needs.itemKinds.add(DISTRIBUTIONS)
    addEach(needs.dataServiceIds, items.distributions, 'dataServiceId')
  },
  [ASSIGNMENTS]: includeItems(ASSIGNMENTS),
  'governanceAssignments.person': (needs, { items }) => {
    needs.itemKinds.add(ASSIGNMENTS)
    addEach(needs.personIds, items.governanceAssignments, 'personId')
  },
  [CUSTODIANS]: includeItems(CUSTODIANS),
  'custodians.organisation': (needs, { items }) => {
    needs.itemKinds.add(CUSTODIANS)
    addEach(needs.organisationIds, items.custodians, 'organisationId')
  },
  dataAssetRelationships: (needs) => needs.itemKinds.add(RELATIONSHIPS),
  'dataAssetRelationships.target': (needs, { items }) => {
    needs.itemKinds.add(RELATIONSHIPS)
    addEach(
      needs.targetIdentifiers,
      items.relationships,
      'targetResourceIdentifier'
    )
  }
})

const PATH_PATTERN = Object.keys(INCLUDERS)
  .map((path) => path.replaceAll('.', String.raw`\.`))
  .join('|')

export const INCLUDE_PARAMETER = Object.freeze({
  [INCLUDE]: Joi.string()
    .max(MAX_INCLUDE_LENGTH)
    .pattern(new RegExp(`^(?:${PATH_PATTERN})(?:,(?:${PATH_PATTERN}))*$`))
})

export function requestedIncludes(query) {
  return query[INCLUDE] ? [...new Set(query[INCLUDE].split(','))] : []
}

export function assertIncludesAllowed(request, includes, { manages }) {
  if (includes.includes(APPROVED_BY) && !manages) {
    logSecurityEvent(request, {
      reason: 'ERR_INCLUDE_NOT_ALLOWED',
      message: 'An include only managers may ask for was refused'
    })
    throw jsonApiError([
      errorObject('INVALID_QUERY_PARAMETER', {
        detail: 'Only people who manage this data asset can include approvedBy',
        source: { parameter: INCLUDE }
      })
    ])
  }
}

function needsOf(includes, context) {
  const needs = {
    itemKinds: new Set(),
    organisationIds: new Set(),
    deliveryGroupIds: new Set(),
    informationAssetIds: new Set(),
    keywordIds: new Set(),
    dataServiceIds: new Set(),
    personIds: new Set(),
    targetIdentifiers: new Set()
  }

  for (const path of includes) {
    INCLUDERS[path](needs, context)
  }

  return needs
}

async function recordResources(db, needs) {
  const [organisations, deliveryGroups, informationAssets, keywords, services] =
    await Promise.all([
      findOrganisations(db, [...needs.organisationIds]),
      Promise.all(
        [...needs.deliveryGroupIds].map((id) => findDeliveryGroup(db, id))
      ),
      findSupportingRecords(db, collectionNames.informationAssets, [
        ...needs.informationAssetIds
      ]),
      findSupportingRecords(db, collectionNames.keywords, [
        ...needs.keywordIds
      ]),
      findSupportingRecords(db, collectionNames.dataServices, [
        ...needs.dataServiceIds
      ])
    ])

  return [
    ...organisations.map(organisationResource),
    ...deliveryGroups.filter(Boolean).map(deliveryGroupResource),
    ...informationAssets.map(informationAssetResource),
    ...keywords.map(keywordResource),
    ...services.map(dataServiceResource)
  ]
}

function personViewFor({ request, manages, items }) {
  if (manages) {
    const showEntraObjectId = request.auth.credentials.scope.includes(
      roles.administrator
    )
    return (person, details) =>
      personResource(person, details, { showEntraObjectId })
  }

  const contactIds = new Set(
    items.governanceAssignments.map(({ personId }) => personId)
  )
  return (person, details) =>
    contactIds.has(person.id)
      ? personContactResource(person, details)
      : personNameResource(person, details)
}

async function peopleResources(request, needs, viewer) {
  if (needs.personIds.size === 0) {
    return []
  }

  const people = await findPeople(request.db, [...needs.personIds])
  const details = await describePeople(
    request,
    people.map(({ entraObjectId }) => entraObjectId)
  )
  const personView = personViewFor({ request, ...viewer })

  return people.map((person) =>
    personView(person, details.get(person.entraObjectId))
  )
}

function uniqueResources(resources) {
  const byKey = new Map(
    resources.map((resource) => [`${resource.type}/${resource.id}`, resource])
  )
  return [...byKey.values()]
}

export async function includedResources(
  request,
  { dataAsset, view, visibleTargets, includes }
) {
  const items = shownItems(dataAsset, view)
  const needs = needsOf(includes, { dataAsset, items })
  const itemsByKind = itemResources(items)
  const people = await peopleResources(request, needs, {
    manages: view.manages,
    items
  })

  const included = uniqueResources([
    ...[...needs.itemKinds].flatMap((kind) => itemsByKind[kind]),
    ...(await recordResources(request.db, needs)),
    ...people,
    ...visibleTargets
      .filter(({ identifier }) => needs.targetIdentifiers.has(identifier))
      .map((target) =>
        dataAssetResource(target, { manages: false, today: view.today })
      )
  ])

  return {
    included,
    providedPersonIds: people
      .filter(({ meta }) => meta.directoryStatus === directoryStatuses.found)
      .map(({ id }) => id)
  }
}
