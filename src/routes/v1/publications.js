import { countPublication } from '#/common/helpers/catalogue-metrics.js'
import { publicationOf } from '#/domain/publication-actions.js'
import {
  publicationActions,
  publicationReadiness,
  stateChangeRefusal
} from '#/domain/publication-states.js'
import { outstandingChecksError } from '#/json-api/publication-checks.js'
import { rateLimitKinds, rateLimitedAs } from '#/plugins/rate-limit.js'
import { assertMayTakeAction } from '#/routes/v1/data-asset-access.js'
import { MANAGER_ROLES } from '#/routes/v1/data-asset-item-changes.js'
import { ADDRESS_PARAMETERS } from '#/routes/v1/data-asset-requests.js'
import {
  ACTION_QUERY,
  PUBLICATION,
  actionContent
} from '#/routes/v1/publication-action-requests.js'
import {
  recommendationsMeta,
  saveAction
} from '#/routes/v1/publication-actions.js'

const PUBLISH = publicationActions.publish

const PUBLISHED = Object.freeze({
  record: 'dataAsset',
  action: 'data-asset-published',
  message: 'Data asset published'
})

async function publishDataAsset(request, h) {
  const { today, dataAsset } = request.app.dataAssetChange
  actionContent(request.payload, 'publications')

  const { outstanding, recommendations } = publicationReadiness(dataAsset, {
    today
  })
  if (outstanding.length > 0) {
    throw outstandingChecksError(outstanding)
  }

  const response = await saveAction(request, h, {
    action: PUBLISH,
    effect: publicationOf(dataAsset, { today }),
    logAs: PUBLISHED,
    meta: recommendationsMeta(recommendations)
  })
  countPublication(request)
  return response
}

const publishRoute = {
  method: 'POST',
  path: '/v1/data-assets/{dataAssetIdentifier}/publications',
  options: {
    auth: { access: { scope: MANAGER_ROLES } },
    plugins: rateLimitedAs(rateLimitKinds.changes),
    ext: {
      onPostAuth: {
        method: assertMayTakeAction((state) =>
          stateChangeRefusal(PUBLISH, state)
        )
      }
    },
    validate: {
      params: ADDRESS_PARAMETERS,
      query: ACTION_QUERY,
      payload: PUBLICATION
    }
  },
  handler: publishDataAsset
}

export const publicationRoutes = [publishRoute]
