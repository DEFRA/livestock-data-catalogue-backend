import Joi from 'joi'

import { httpStatus } from '#/common/constants/http-status.js'
import {
  MAX_ADDRESS_LENGTH,
  MAX_DATA_ASSET_LIST_ITEMS
} from '#/common/constants/limits.js'
import { LOWER_CASE_UUID_PATTERN } from '#/common/constants/patterns.js'
import {
  RELATIONSHIPS,
  relationshipChangeEffect,
  relationshipHistoryChanges,
  relationshipProblem,
  relationshipProblems,
  relationshipTargetKind,
  relationshipTargetKinds
} from '#/domain/data-asset-relationships.js'
import { canSee } from '#/domain/permissions.js'
import { unknownCodeDetail } from '#/domain/reference-values.js'
import { relationshipResource } from '#/json-api/data-asset-items.js'
import {
  newResourceContent,
  newResourceDocument
} from '#/json-api/new-resource.js'
import { linkedId, toOneRelationship } from '#/json-api/relationships.js'
import { requestFields } from '#/json-api/request-fields.js'
import { rateLimitKinds, rateLimitedAs } from '#/plugins/rate-limit.js'
import { relationshipTypes } from '#/reference-data/code-lists.js'
import { codesOf } from '#/reference-data/frozen-list.js'
import { itemChangeKinds } from '#/reference-data/internal-codes.js'
import {
  addDataAssetRelationship,
  newRelationshipId,
  removeDataAssetRelationship
} from '#/repositories/data-asset-updates.js'
import { findDataAsset } from '#/repositories/data-assets.js'
import {
  assertMayChangeDataAsset,
  databaseOf,
  notFoundError,
  refusedError,
  withDataAssetLock
} from '#/routes/v1/data-asset-access.js'
import {
  MANAGER_ROLES,
  itemChangeBy,
  itemChangeResponse,
  itemHistoryEntries,
  logItemChangeSaved,
  savedItemChange
} from '#/routes/v1/data-asset-item-changes.js'
import { ADDRESS_PARAMETERS } from '#/routes/v1/data-asset-requests.js'

const LIST_ADDRESS =
  '/v1/data-assets/{dataAssetIdentifier}/data-asset-relationships'
const RELATIONSHIP_ADDRESS = `${LIST_ADDRESS}/{relationshipId}`
const RELATIONSHIP_TYPE = 'relationshipType'
const TARGET_POINTER = '/data/attributes/targetResourceIdentifier'
const TYPE_POINTER = `/data/relationships/${RELATIONSHIP_TYPE}`
const RELATIONSHIP_TYPE_CODES = Object.freeze(codesOf(relationshipTypes))

const NEW_RELATIONSHIP = newResourceDocument(
  {
    targetResourceIdentifier: Joi.string()
      .trim()
      .max(MAX_ADDRESS_LENGTH)
      .empty('')
      .required(),
    description: requestFields.text
  },
  {
    [RELATIONSHIP_TYPE]: toOneRelationship(
      'relationshipTypes',
      requestFields.code
    ).required()
  }
)

const RELATIONSHIP_ADDRESS_PARAMETERS = ADDRESS_PARAMETERS.keys({
  relationshipId: Joi.string().pattern(LOWER_CASE_UUID_PATTERN).required()
})

const RELATIONSHIP_RECORD = 'dataAssetRelationship'
const ADDED = Object.freeze({
  record: 'dataAsset',
  action: 'data-asset-relationship-added',
  message: 'Data asset relationship added'
})
const REMOVED = Object.freeze({
  record: 'dataAsset',
  action: 'data-asset-relationship-removed',
  message: 'Data asset relationship removed'
})

export function relationshipsListFullError() {
  return refusedError('LIST_FULL', {
    detail: `A data asset can have up to ${MAX_DATA_ASSET_LIST_ITEMS.relationships} related resources`
  })
}

function assertKnownRelationshipType(code) {
  if (!RELATIONSHIP_TYPE_CODES.includes(code)) {
    throw refusedError('UNKNOWN_CODE', {
      detail: unknownCodeDetail(code, 'Relationship Type'),
      source: { pointer: TYPE_POINTER }
    })
  }
}

async function assertVisibleTarget(request, identifier) {
  const { user, today } = request.app.dataAssetChange
  const target = await findDataAsset(request.db, identifier, {
    forChange: true
  })

  if (!target || !canSee(user, target, today)) {
    throw refusedError('UNKNOWN_DATA_ASSET', {
      source: { pointer: TARGET_POINTER }
    })
  }
}

function assertMayBeAdded(dataAsset, relationship, kind) {
  const problem = relationshipProblem(dataAsset, relationship)

  if (problem === relationshipProblems.alreadyRecorded) {
    throw refusedError('RELATIONSHIP_ALREADY_RECORDED')
  }
  if (kind === relationshipTargetKinds.invalid) {
    throw refusedError('INVALID_RELATIONSHIP_TARGET', {
      source: { pointer: TARGET_POINTER }
    })
  }
  if (kind === relationshipTargetKinds.itself) {
    throw refusedError('RELATED_TO_ITSELF', {
      source: { pointer: TARGET_POINTER }
    })
  }
  if (problem === relationshipProblems.listFull) {
    throw relationshipsListFullError()
  }
}

function changeBy(request) {
  const { dataAsset } = request.app.dataAssetChange
  return itemChangeBy(request, relationshipChangeEffect(dataAsset))
}

async function checkedAndAdded(request, { relationship, kind }) {
  const { dataAsset } = request.app.dataAssetChange

  if (kind === relationshipTargetKinds.dataAsset) {
    await assertVisibleTarget(request, relationship.targetResourceIdentifier)
  }
  assertMayBeAdded(dataAsset, relationship, kind)

  const change = changeBy(request)
  const added = { id: newRelationshipId(), ...relationship }
  const recorded = relationshipHistoryChanges(itemChangeKinds.added, added)
  const { dataAsset: saved } = savedItemChange(
    request,
    await addDataAssetRelationship(databaseOf(request), {
      ...change.saved,
      relationship: added,
      entries: itemHistoryEntries(recorded, change)
    })
  )

  return { dataAsset: saved, relationship: added, recorded, change }
}

function addRelationship(request, relationship) {
  const { dataAsset } = request.app.dataAssetChange
  const kind = relationshipTargetKind(
    relationship.targetResourceIdentifier,
    dataAsset.identifier
  )
  const add = () => checkedAndAdded(request, { relationship, kind })

  return kind === relationshipTargetKinds.dataAsset
    ? withDataAssetLock(request, relationship.targetResourceIdentifier, add)
    : add()
}

const addRoute = {
  method: 'POST',
  path: LIST_ADDRESS,
  options: {
    auth: { access: { scope: MANAGER_ROLES } },
    plugins: rateLimitedAs(rateLimitKinds.changes),
    ext: { onPostAuth: { method: assertMayChangeDataAsset } },
    validate: { params: ADDRESS_PARAMETERS, payload: NEW_RELATIONSHIP }
  },
  handler: async (request, h) => {
    const { attributes, relationships } = newResourceContent(
      request.payload,
      RELATIONSHIPS
    )
    const relationshipTypeCode = linkedId(relationships, RELATIONSHIP_TYPE)
    assertKnownRelationshipType(relationshipTypeCode)

    const { dataAsset, relationship, recorded, change } = await addRelationship(
      request,
      {
        targetResourceIdentifier: attributes.targetResourceIdentifier,
        relationshipTypeCode,
        ...(attributes.description && { description: attributes.description })
      }
    )
    logItemChangeSaved(request, ADDED, change, recorded, {
      record: RELATIONSHIP_RECORD,
      id: relationship.id
    })

    return itemChangeResponse(h, dataAsset, {
      effect: change.effect,
      data: relationshipResource(relationship)
    }).code(httpStatus.created)
  }
}

const removeRoute = {
  method: 'DELETE',
  path: RELATIONSHIP_ADDRESS,
  options: {
    auth: { access: { scope: MANAGER_ROLES } },
    plugins: rateLimitedAs(rateLimitKinds.changes),
    ext: { onPostAuth: { method: assertMayChangeDataAsset } },
    validate: { params: RELATIONSHIP_ADDRESS_PARAMETERS }
  },
  handler: async (request, h) => {
    const { relationshipId } = request.params
    const { dataAsset: stored } = request.app.dataAssetChange

    const removed = (stored.relationships ?? []).find(
      ({ id }) => id === relationshipId
    )
    if (!removed) {
      throw notFoundError()
    }

    const change = changeBy(request)
    const recorded = relationshipHistoryChanges(
      itemChangeKinds.removed,
      removed
    )
    const { dataAsset } = savedItemChange(
      request,
      await removeDataAssetRelationship(databaseOf(request), {
        ...change.saved,
        relationshipId,
        entries: itemHistoryEntries(recorded, change)
      })
    )
    logItemChangeSaved(request, REMOVED, change, recorded, {
      record: RELATIONSHIP_RECORD,
      id: removed.id
    })

    return itemChangeResponse(h, dataAsset, { effect: change.effect })
  }
}

export const dataAssetRelationshipRoutes = [addRoute, removeRoute]
