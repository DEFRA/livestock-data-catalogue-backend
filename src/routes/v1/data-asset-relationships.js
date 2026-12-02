import Joi from 'joi'

import { httpStatus } from '#/common/constants/http-status.js'
import {
  MAX_ADDRESS_LENGTH,
  MAX_DATA_ASSET_LIST_ITEMS
} from '#/common/constants/limits.js'
import { LOWER_CASE_UUID_PATTERN } from '#/common/constants/patterns.js'
import { roles } from '#/common/constants/roles.js'
import { logRecordSaved } from '#/common/helpers/logging/record-saved.js'
import {
  auditedChange,
  changeHistoryEntries
} from '#/domain/data-asset-changes.js'
import {
  RELATIONSHIPS,
  relationshipChangeEffect,
  relationshipHistoryChanges,
  relationshipProblem,
  relationshipProblems,
  relationshipTargetKind,
  relationshipTargetKinds
} from '#/domain/data-asset-relationships.js'
import { canSee, roleActedIn } from '#/domain/permissions.js'
import { unknownCodeDetail } from '#/domain/reference-values.js'
import { relationshipResource } from '#/json-api/data-asset-items.js'
import { revisionMismatchError } from '#/json-api/entity-tags.js'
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
import { dataAssetOutcomes, findDataAsset } from '#/repositories/data-assets.js'
import {
  assertMayChangeDataAsset,
  dataAssetResponse,
  databaseOf,
  notFoundError,
  refusedError,
  withDataAssetLock
} from '#/routes/v1/data-asset-access.js'
import { ADDRESS_PARAMETERS } from '#/routes/v1/data-asset-requests.js'

const LIST_ADDRESS =
  '/v1/data-assets/{dataAssetIdentifier}/data-asset-relationships'
const RELATIONSHIP_ADDRESS = `${LIST_ADDRESS}/{relationshipId}`
const RELATIONSHIP_TYPE = 'relationshipType'
const TARGET_POINTER = '/data/attributes/targetResourceIdentifier'
const TYPE_POINTER = `/data/relationships/${RELATIONSHIP_TYPE}`
const RELATIONSHIP_TYPE_CODES = Object.freeze(codesOf(relationshipTypes))
const MANAGER_ROLES = Object.freeze([roles.dataSteward, roles.administrator])

// The target is any text up to an address's length: one that's neither a
// data asset's identifier nor an `https` address gets 422
// INVALID_RELATIONSHIP_TARGET, as the contract says, not a 400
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

// A relationship is looked up only inside the data asset in the address:
// anything that isn't a lower-case UUID gets 404
const RELATIONSHIP_ADDRESS_PARAMETERS = ADDRESS_PARAMETERS.keys({
  relationshipId: Joi.string().pattern(LOWER_CASE_UUID_PATTERN).required()
})

// One line, and one audit event, for each relationship added or removed,
// with only the data asset's identifier, and the member names of a
// material change (`logRecordSaved`)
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

// The rules, section 5, step 7: the relationship type is in its code list
function assertKnownRelationshipType(code) {
  if (!RELATIONSHIP_TYPE_CODES.includes(code)) {
    throw refusedError('UNKNOWN_CODE', {
      detail: unknownCodeDetail(code, 'Relationship Type'),
      source: { pointer: TYPE_POINTER }
    })
  }
}

// The rules, section 5, step 7: a data asset target exists and the user
// can see it. One that doesn't and one they can't see get the same 404,
// so a hidden identifier is never revealed (A3)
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

// The rules, section 5, steps 8 and 10: the same target and type aren't
// recorded already (S16), the target is a data asset or an `https`
// address (BQ20) other than the data asset itself, and the list has room
// (A8)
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
    throw refusedError('LIST_FULL', {
      detail: `A data asset can have up to ${MAX_DATA_ASSET_LIST_ITEMS.relationships} related resources`
    })
  }
}

function savedChange(request, { outcome, ...saved }) {
  const errorFor = {
    [dataAssetOutcomes.notFound]: notFoundError,
    [dataAssetOutcomes.revisionMismatch]: () => revisionMismatchError(request)
  }[outcome]

  if (errorFor) {
    throw errorFor()
  }
  return saved
}

// Who saves the change and when, the revision it's made against, and what
// it does to the data asset's publication state, from the one definition
// of a material change (rules, section 4)
function changeBy(request) {
  const { user, dataAsset, revision, today } = request.app.dataAssetChange
  const userId = request.auth.credentials.user.id
  const now = new Date()
  const effect = relationshipChangeEffect(dataAsset)

  return {
    effect,
    madeBy: { userId, roleCode: roleActedIn(user) },
    saved: {
      id: dataAsset.id,
      revision,
      today,
      returnedToDraft: effect.returnedToDraft,
      userId,
      now
    }
  }
}

function entriesOf(recorded, { effect, madeBy, saved }) {
  return changeHistoryEntries(recorded, { effect, madeBy, now: saved.now })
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
  const { dataAsset: saved } = savedChange(
    request,
    await addDataAssetRelationship(databaseOf(request), {
      ...change.saved,
      relationship: added,
      entries: entriesOf(recorded, change)
    })
  )

  return { dataAsset: saved, relationship: added, recorded, change }
}

// Adding a relationship to a data asset takes the lock on its identifier,
// so the target can't be deleted at the same moment (A6, D42)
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

function logSaved(request, saved, { effect, madeBy }, recorded) {
  const { dataAsset } = request.app.dataAssetChange
  logRecordSaved(
    request,
    { ...saved, roleCode: madeBy.roleCode },
    dataAsset.identifier,
    auditedChange(recorded, effect)
  )
}

const addRoute = {
  method: 'POST',
  path: LIST_ADDRESS,
  options: {
    auth: { access: { scope: MANAGER_ROLES } },
    plugins: rateLimitedAs(rateLimitKinds.changes),
    // Who and what, the state and the revision, before the body is checked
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
    logSaved(request, ADDED, change, recorded)

    // A relationship has no address of its own, so no Location header (A7)
    return dataAssetResponse(h, dataAsset, {
      data: relationshipResource(relationship),
      meta: { returnedToDraft: change.effect.returnedToDraft }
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

    // Its managers see every relationship, including one whose target
    // they can't see, so they can remove it (A3)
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
    const { dataAsset } = savedChange(
      request,
      await removeDataAssetRelationship(databaseOf(request), {
        ...change.saved,
        relationshipId,
        entries: entriesOf(recorded, change)
      })
    )
    logSaved(request, REMOVED, change, recorded)

    // A change inside a data asset, so 200 with `meta`, not 204 (A5)
    return dataAssetResponse(h, dataAsset, {
      meta: { returnedToDraft: change.effect.returnedToDraft }
    })
  }
}

/**
 * A data asset's relationships to other data assets and to resources
 * outside the catalogue (API, section 6.2; S16, Q9, Q20). Its managers add
 * a relationship to a data asset they can see, by its identifier, or to an
 * `https` address, and remove any relationship, with the data asset's
 * `If-Match`. Relationships aren't material, so `meta.returnedToDraft` is
 * always false (A5).
 */
export const dataAssetRelationshipRoutes = [addRoute, removeRoute]
