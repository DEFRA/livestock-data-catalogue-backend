import Joi from 'joi'

import { httpStatus } from '#/common/constants/http-status.js'
import { LOWER_CASE_UUID_PATTERN } from '#/common/constants/patterns.js'
import { everyone, roles } from '#/common/constants/roles.js'
import { logRecordSaved } from '#/common/helpers/logging/record-saved.js'
import { collectionNames } from '#/database/collection-names.js'
import { changesAnything } from '#/domain/changes.js'
import { changesToDeliveryGroup } from '#/domain/delivery-groups.js'
import {
  changeContent,
  changedResourceDocument
} from '#/json-api/changed-resource.js'
import {
  matchingRevision,
  revisionMismatchError,
  withEntityTag
} from '#/json-api/entity-tags.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'
import {
  newResourceContent,
  newResourceDocument
} from '#/json-api/new-resource.js'
import {
  pageLinksAndMeta,
  pageQueryParameters,
  requestedPage
} from '#/json-api/pages.js'
import { linkedId, toOneRelationship } from '#/json-api/relationships.js'
import { notRemovable, requestFields } from '#/json-api/request-fields.js'
import { shownAttributes, systemMeta } from '#/json-api/resources.js'
import { rateLimitKinds, rateLimitedAs } from '#/plugins/rate-limit.js'
import {
  addDeliveryGroup,
  changeDeliveryGroup,
  findDeliveryGroup,
  listDeliveryGroups
} from '#/repositories/delivery-groups.js'
import { isDuplicateKeyOn } from '#/repositories/duplicate-keys.js'
import { organisationExists } from '#/repositories/organisations.js'
import { revisionOutcomes } from '#/repositories/system-attributes.js'

const DELIVERY_GROUPS = collectionNames.deliveryGroups
const ORGANISATIONS = collectionNames.organisations
const LIST_ADDRESS = '/v1/delivery-groups'
const DELIVERY_GROUP_ADDRESS = `${LIST_ADDRESS}/{deliveryGroupId}`

const NAME_POINTER = '/data/attributes/name'
const ORGANISATION_POINTER = '/data/relationships/organisation'

// The relationship's name in the API
const ORGANISATION = 'organisation'

// What the rules can decide about a change, besides the repository's
// revisionOutcomes
const ruleOutcomes = Object.freeze({ nameInUse: 'NAME_IN_USE' })

// What a delivery group's resource shows as attributes: listed, so a field
// added to the record later is never shown by accident
const ATTRIBUTE_NAMES = Object.freeze(['name', 'description'])

// The delivery group's internal ID in the address. Anything that isn't a
// lower-case UUID gets 404, the same as an unknown one
const ADDRESS_PARAMETERS = Joi.object({
  deliveryGroupId: Joi.string().pattern(LOWER_CASE_UUID_PATTERN).required()
})

// Any text is let through as the organisation's ID, so one that isn't a
// UUID gets 404 UNKNOWN_ORGANISATION, the same as one that names no
// organisation (rules, section 5.1)
const NEW_DELIVERY_GROUP = newResourceDocument(
  {
    name: requestFields.name.required(),
    description: requestFields.text
  },
  {
    [ORGANISATION]: toOneRelationship(
      ORGANISATIONS,
      Joi.string().allow('')
    ).required()
  }
)

// `null` removes the description. The name can only be replaced. The
// organisation is let through in any form, so the route can refuse it with
// 403 READ_ONLY (rules, section 5.3)
const DELIVERY_GROUP_CHANGE = changedResourceDocument({
  attributes: {
    name: notRemovable(requestFields.name),
    description: requestFields.text.allow(null)
  },
  relationships: { [ORGANISATION]: Joi.any() }
})

// One line for each delivery group created or changed, with only its ID
// (`logRecordSaved`)
const CREATED = Object.freeze({
  record: 'deliveryGroup',
  action: 'delivery-group-created',
  message: 'Delivery group created'
})
const CHANGED = Object.freeze({
  record: 'deliveryGroup',
  action: 'delivery-group-changed',
  message: 'Delivery group changed'
})

function addressOf(id) {
  return `${LIST_ADDRESS}/${id}`
}

// A delivery group as a JSON:API resource, always with its organisation
function toResource(deliveryGroup) {
  const { id, organisationId } = deliveryGroup

  return {
    type: DELIVERY_GROUPS,
    id,
    attributes: shownAttributes(deliveryGroup, ATTRIBUTE_NAMES),
    relationships: {
      [ORGANISATION]: { data: { type: ORGANISATIONS, id: organisationId } }
    },
    links: { self: addressOf(id) },
    meta: systemMeta(deliveryGroup)
  }
}

function deliveryGroupResponse(h, deliveryGroup) {
  return withEntityTag(
    h.response({ data: toResource(deliveryGroup) }),
    deliveryGroup.systemRevisionNumber
  )
}

function changeBy(request) {
  return { userId: request.auth.credentials.user.id, now: new Date() }
}

function notFoundError() {
  return jsonApiError([errorObject('NOT_FOUND')])
}

function nameInUseError() {
  return jsonApiError([
    errorObject('NAME_IN_USE', { source: { pointer: NAME_POINTER } })
  ])
}

// The rules, section 5, step 7: the organisation exists. An ID that isn't
// a lower-case UUID names none
async function assertOrganisationExists(db, organisationId) {
  const exists =
    LOWER_CASE_UUID_PATTERN.test(organisationId) &&
    (await organisationExists(db, organisationId))

  if (!exists) {
    throw jsonApiError([
      errorObject('UNKNOWN_ORGANISATION', {
        source: { pointer: ORGANISATION_POINTER }
      })
    ])
  }
}

// The rules, section 5.3: a delivery group's organisation never changes,
// so a change that sends it is refused, even with the organisation it has
function assertOrganisationNotSent(relationships) {
  if (Object.hasOwn(relationships, ORGANISATION)) {
    throw jsonApiError([
      errorObject('READ_ONLY', { source: { pointer: ORGANISATION_POINTER } })
    ])
  }
}

// A name another save took is refused by the unique index, so the write
// itself decides, even when 2 renames happen at once
async function saveChange(db, change) {
  try {
    return await changeDeliveryGroup(db, change)
  } catch (error) {
    if (isDuplicateKeyOn(error, 'name')) {
      return { outcome: ruleOutcomes.nameInUse }
    }
    throw error
  }
}

function changedDeliveryGroup(request, { outcome, deliveryGroup }) {
  const errorFor = {
    [revisionOutcomes.notFound]: notFoundError,
    [revisionOutcomes.revisionMismatch]: () => revisionMismatchError(request),
    [ruleOutcomes.nameInUse]: nameInUseError
  }[outcome]

  if (errorFor) {
    throw errorFor()
  }

  return deliveryGroup
}

const listRoute = {
  method: 'GET',
  path: LIST_ADDRESS,
  options: {
    auth: { access: { scope: everyone } },
    validate: { query: Joi.object(pageQueryParameters) }
  },
  handler: async (request) => {
    const page = requestedPage(request.query)
    const { total, deliveryGroups } = await listDeliveryGroups(request.db, {
      skip: page.skip,
      limit: page.size
    })

    return {
      data: deliveryGroups.map(toResource),
      ...pageLinksAndMeta(LIST_ADDRESS, page, total)
    }
  }
}

const readRoute = {
  method: 'GET',
  path: DELIVERY_GROUP_ADDRESS,
  options: {
    auth: { access: { scope: everyone } },
    validate: { params: ADDRESS_PARAMETERS }
  },
  handler: async (request, h) => {
    const deliveryGroup = await findDeliveryGroup(
      request.db,
      request.params.deliveryGroupId
    )

    if (!deliveryGroup) {
      throw notFoundError()
    }

    return deliveryGroupResponse(h, deliveryGroup)
  }
}

const createRoute = {
  method: 'POST',
  path: LIST_ADDRESS,
  options: {
    auth: { access: { scope: [roles.administrator] } },
    plugins: rateLimitedAs(rateLimitKinds.changes),
    validate: { payload: NEW_DELIVERY_GROUP }
  },
  handler: async (request, h) => {
    const { attributes, relationships } = newResourceContent(
      request.payload,
      DELIVERY_GROUPS
    )
    const organisationId = linkedId(relationships, ORGANISATION)
    await assertOrganisationExists(request.db, organisationId)

    const result = await addDeliveryGroup(
      request.db,
      { ...attributes, organisationId },
      changeBy(request)
    )

    if (!result.added) {
      throw nameInUseError()
    }

    const { deliveryGroup } = result
    logRecordSaved(request, CREATED, deliveryGroup.id)

    return deliveryGroupResponse(h, deliveryGroup)
      .code(httpStatus.created)
      .location(addressOf(deliveryGroup.id))
  }
}

const changeRoute = {
  method: 'PATCH',
  path: DELIVERY_GROUP_ADDRESS,
  options: {
    auth: { access: { scope: [roles.administrator] } },
    plugins: rateLimitedAs(rateLimitKinds.changes),
    validate: { params: ADDRESS_PARAMETERS, payload: DELIVERY_GROUP_CHANGE }
  },
  handler: async (request, h) => {
    const { deliveryGroupId } = request.params
    const stored = await findDeliveryGroup(request.db, deliveryGroupId, {
      forChange: true
    })

    if (!stored) {
      throw notFoundError()
    }

    // Hapi has already checked the body's shape (400). Then, in the order
    // of the rules, section 5: the record, its revision, whether the body's
    // type and id are the address's, and the organisation, which can't
    // change
    const revision = matchingRevision(request, stored.systemRevisionNumber)
    const { attributes, relationships } = changeContent(request.payload, {
      type: DELIVERY_GROUPS,
      id: deliveryGroupId
    })
    assertOrganisationNotSent(relationships)
    const changes = changesToDeliveryGroup(stored, attributes)

    // Saving the values it already has changes nothing (D40)
    if (!changesAnything(changes)) {
      return deliveryGroupResponse(h, stored)
    }

    const result = await saveChange(request.db, {
      id: deliveryGroupId,
      revision,
      ...changes,
      ...changeBy(request)
    })
    const deliveryGroup = changedDeliveryGroup(request, result)
    logRecordSaved(request, CHANGED, deliveryGroupId)

    return deliveryGroupResponse(h, deliveryGroup)
  }
}

/**
 * The delivery groups API (API, sections 6.3 and 6.5; S04). Everyone with a
 * catalogue role can list and read delivery groups. A catalogue
 * administrator can create one in an organisation that exists, and rename
 * it or change its description, with the delivery group's `If-Match`. Names
 * are unique ignoring case. Its organisation never changes. Data assets link
 * to a delivery group by its internal ID, so a rename keeps every link
 * (S07). Delivery groups are never deleted in Phase 1 (BQ5).
 */
export const deliveryGroupRoutes = [
  listRoute,
  readRoute,
  createRoute,
  changeRoute
]
