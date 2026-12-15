import Joi from 'joi'

import { httpStatus } from '#/common/constants/http-status.js'
import { LOWER_CASE_UUID_PATTERN } from '#/common/constants/patterns.js'
import { everyone, roles } from '#/common/constants/roles.js'
import { logRecordSaved } from '#/common/helpers/logging/record-saved.js'
import { collectionNames } from '#/database/collection-names.js'
import { madeByRoles } from '#/reference-data/internal-codes.js'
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
import { assertOrganisationExists } from '#/routes/v1/organisations.js'
import {
  addDeliveryGroup,
  changeDeliveryGroup,
  findDeliveryGroup,
  listDeliveryGroups
} from '#/repositories/delivery-groups.js'
import { isDuplicateKeyOn } from '#/repositories/duplicate-keys.js'
import { revisionOutcomes } from '#/repositories/system-attributes.js'

const DELIVERY_GROUPS = collectionNames.deliveryGroups
const ORGANISATIONS = collectionNames.organisations
const LIST_ADDRESS = '/v1/delivery-groups'
const DELIVERY_GROUP_ADDRESS = `${LIST_ADDRESS}/{deliveryGroupId}`

const NAME_POINTER = '/data/attributes/name'
const ORGANISATION_POINTER = '/data/relationships/organisation'

const ORGANISATION = 'organisation'

const ruleOutcomes = Object.freeze({ nameInUse: 'NAME_IN_USE' })

const ATTRIBUTE_NAMES = Object.freeze(['name', 'description'])

const ADDRESS_PARAMETERS = Joi.object({
  deliveryGroupId: Joi.string().pattern(LOWER_CASE_UUID_PATTERN).required()
})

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

const DELIVERY_GROUP_CHANGE = changedResourceDocument({
  attributes: {
    name: notRemovable(requestFields.name),
    description: requestFields.text.allow(null)
  },
  relationships: { [ORGANISATION]: Joi.any() }
})

const CREATED = Object.freeze({
  record: 'deliveryGroup',
  action: 'delivery-group-created',
  message: 'Delivery group created',
  roleCode: madeByRoles.catalogueAdministrator
})
const CHANGED = Object.freeze({
  record: 'deliveryGroup',
  action: 'delivery-group-changed',
  message: 'Delivery group changed',
  roleCode: madeByRoles.catalogueAdministrator
})

function addressOf(id) {
  return `${LIST_ADDRESS}/${id}`
}

export function deliveryGroupResource(deliveryGroup) {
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
    h.response({ data: deliveryGroupResource(deliveryGroup) }),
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

function assertOrganisationNotSent(relationships) {
  if (Object.hasOwn(relationships, ORGANISATION)) {
    throw jsonApiError([
      errorObject('READ_ONLY', { source: { pointer: ORGANISATION_POINTER } })
    ])
  }
}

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
      data: deliveryGroups.map(deliveryGroupResource),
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

    const revision = matchingRevision(request, stored.systemRevisionNumber)
    const { attributes, relationships } = changeContent(request.payload, {
      type: DELIVERY_GROUPS,
      id: deliveryGroupId
    })
    assertOrganisationNotSent(relationships)
    const changes = changesToDeliveryGroup(stored, attributes)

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

export const deliveryGroupRoutes = [
  listRoute,
  readRoute,
  createRoute,
  changeRoute
]
