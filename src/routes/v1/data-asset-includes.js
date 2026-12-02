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

// What `include` can add to a data asset (API, section 6.1). A path with a
// dot also includes the items it passes through, as JSON:API asks, so a
// compound document always has full linkage. `approvedBy` is only for
// people who manage the data asset (A4).

const APPROVED_BY = 'approvedBy'
const INCLUDE = 'include'
const MAX_INCLUDE_LENGTH = 400

// The kinds of embedded item a path can include, as `itemResources` names
// them
const DISTRIBUTIONS = 'distributions'
const ASSIGNMENTS = 'governanceAssignments'
const CUSTODIANS = 'custodians'
const RELATIONSHIPS = 'relationships'

// What each path adds to what's read: the IDs of the records to include,
// and the kinds of embedded item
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
  [APPROVED_BY]: (needs, { dataAsset }) =>
    addId(needs.personIds, dataAsset.approvedByPersonId),
  keywords: (needs, { dataAsset }) => {
    for (const id of dataAsset.keywordIds ?? []) {
      needs.keywordIds.add(id)
    }
  },
  [DISTRIBUTIONS]: (needs) => needs.itemKinds.add(DISTRIBUTIONS),
  'distributions.dataService': (needs, { items }) => {
    needs.itemKinds.add(DISTRIBUTIONS)
    addEach(needs.dataServiceIds, items.distributions, 'dataServiceId')
  },
  [ASSIGNMENTS]: (needs) => needs.itemKinds.add(ASSIGNMENTS),
  'governanceAssignments.person': (needs, { items }) => {
    needs.itemKinds.add(ASSIGNMENTS)
    addEach(needs.personIds, items.governanceAssignments, 'personId')
  },
  [CUSTODIANS]: (needs) => needs.itemKinds.add(CUSTODIANS),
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

/**
 * The `include` query parameter's Joi rules: paths from the allow-list,
 * separated by commas. Anything else gets 400 INVALID_QUERY_PARAMETER.
 */
export const INCLUDE_PARAMETER = Object.freeze({
  [INCLUDE]: Joi.string()
    .max(MAX_INCLUDE_LENGTH)
    .pattern(new RegExp(`^(?:${PATH_PATTERN})(?:,(?:${PATH_PATTERN}))*$`))
})

/**
 * The paths a validated query asks to include, each once.
 * @param {{ include?: string }} query
 * @returns {string[]}
 */
export function requestedIncludes(query) {
  return query[INCLUDE] ? [...new Set(query[INCLUDE].split(','))] : []
}

/**
 * Refuses `include=approvedBy` from anyone who doesn't manage the data
 * asset, with 400 INVALID_QUERY_PARAMETER, as JSON:API asks for an include
 * path the server doesn't support for them (rules, section 9; A4). The UI
 * never asks for it, so it's logged as a security event. The caller checks
 * the user can see the data asset first, so this never reveals a hidden
 * one.
 * @param {import('@hapi/hapi').Request} request
 * @param {string[]} includes
 * @param {{ manages: boolean }} viewer
 */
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

// Managers get each person as the people API shows them. Anyone else gets
// a current Data Owner's or Data Steward's name, email address and
// organisation, and the creator's or last reviewer's name only (A4). A
// person who is both is shown once, with their contact details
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

/**
 * The resources a read of a data asset asked for with `include`, each
 * once, as this user may see them, and the internal IDs of the people
 * whose names or email addresses they give, for the audit stream.
 * @param {import('@hapi/hapi').Request} request
 * @param {object} reading
 * @param {object} reading.dataAsset as the data assets repository gives it
 * @param {{ manages: boolean, today: Date, visibleIdentifiers: ReadonlySet<string> }} reading.view
 * @param {object[]} reading.visibleTargets the related data assets the
 *   user can see
 * @param {string[]} reading.includes from `requestedIncludes`
 * @returns {Promise<{ included: object[], providedPersonIds: string[] }>}
 */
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
