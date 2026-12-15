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
import { relationshipsListFullError } from '#/routes/v1/data-asset-relationships.js'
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
    throw relationshipsListFullError()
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

export const deprecationRoutes = [deprecateRoute]
