import { MAX_DATA_ASSET_LIST_ITEMS } from '#/common/constants/limits.js'
import { canSee, isVisibleToEveryone } from '#/domain/permissions.js'
import { deprecationOf } from '#/domain/publication-actions.js'
import {
  publicationActions,
  stateChangeRefusal
} from '#/domain/publication-states.js'
import { linkedId } from '#/json-api/relationships.js'
import { rateLimitKinds, rateLimitedAs } from '#/plugins/rate-limit.js'
import { newRelationshipId } from '#/repositories/data-asset-updates.js'
import { findDataAsset } from '#/repositories/data-assets.js'
import {
  assertMayTakeAction,
  refusedError
} from '#/routes/v1/data-asset-access.js'
import { MANAGER_ROLES } from '#/routes/v1/data-asset-item-changes.js'
import { ADDRESS_PARAMETERS } from '#/routes/v1/data-asset-requests.js'
import {
  ACTION_QUERY,
  DEPRECATION,
  REPLACEMENT,
  actionContent
} from '#/routes/v1/publication-action-requests.js'
import { saveAction } from '#/routes/v1/publication-actions.js'

const DEPRECATE = publicationActions.deprecate
const REPLACEMENT_POINTER = `/data/relationships/${REPLACEMENT}`

// One line, and one audit event, for each data asset deprecated, with only
// its identifier and the members it changed (`logRecordSaved`)
const DEPRECATED = Object.freeze({
  record: 'dataAsset',
  action: 'data-asset-deprecated',
  message: 'Data asset deprecated'
})

function invalidReplacementError() {
  return refusedError('INVALID_REPLACEMENT', {
    source: { pointer: REPLACEMENT_POINTER }
  })
}

// The rules, section 3: the replacement is a data asset the user can see,
// else 404 UNKNOWN_DATA_ASSET, the same whether it doesn't exist or is
// hidden, so a hidden identifier is never revealed (A3); and it's a
// published or deprecated one other than itself, else 422
// INVALID_REPLACEMENT. A replacement retired after this check is still
// hidden from catalogue users, because they can't see a retired data
// asset (rules, section 9), so no lock is needed
async function assertValidReplacement(request, identifier) {
  const { user, today, dataAsset } = request.app.dataAssetChange

  if (identifier === dataAsset.identifier) {
    throw invalidReplacementError()
  }

  const replacement = await findDataAsset(request.db, identifier, {
    forChange: true
  })
  if (!replacement || !canSee(user, replacement, today)) {
    throw refusedError('UNKNOWN_DATA_ASSET', {
      source: { pointer: REPLACEMENT_POINTER }
    })
  }
  if (!isVisibleToEveryone(replacement.publicationStateCode)) {
    throw invalidReplacementError()
  }
}

async function deprecateDataAsset(request, h) {
  const { dataAsset } = request.app.dataAssetChange
  const { relationships } = actionContent(request.payload, 'deprecations')
  const identifier = linkedId(relationships, REPLACEMENT)

  if (identifier !== null) {
    await assertValidReplacement(request, identifier)
  }

  const effect = deprecationOf(dataAsset, {
    replacement: identifier && {
      id: newRelationshipId(),
      targetResourceIdentifier: identifier
    }
  })
  if (effect.listFull) {
    throw refusedError('LIST_FULL', {
      detail: `A data asset can have up to ${MAX_DATA_ASSET_LIST_ITEMS.relationships} related resources`
    })
  }

  return saveAction(request, h, {
    action: DEPRECATE,
    effect,
    logAs: DEPRECATED
  })
}

const deprecateRoute = {
  method: 'POST',
  path: '/v1/data-assets/{dataAssetIdentifier}/deprecations',
  options: {
    auth: { access: { scope: MANAGER_ROLES } },
    plugins: rateLimitedAs(rateLimitKinds.changes),
    // Who and what, the state and the revision, before the body is checked
    ext: {
      onPostAuth: {
        method: assertMayTakeAction((state) =>
          stateChangeRefusal(DEPRECATE, state)
        )
      }
    },
    validate: {
      params: ADDRESS_PARAMETERS,
      query: ACTION_QUERY,
      payload: DEPRECATION
    }
  },
  handler: deprecateDataAsset
}

/**
 * Deprecating a data asset (API, section 6.1; S11, S16): its managers
 * deprecate a published data asset, with its `If-Match`, naming the data
 * asset that replaces it, or `null` for none. A replacement adds a
 * REPLACED_BY relationship, replacing any earlier one. Catalogue users
 * still see a deprecated data asset, and it must stay complete (Q42).
 * Anything but a published data asset gets 409 INVALID_STATE_CHANGE.
 */
export const deprecationRoutes = [deprecateRoute]
