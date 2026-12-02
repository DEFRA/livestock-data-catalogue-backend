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

// One line, and one audit event, for each data asset published, with only
// its identifier and the members it set (`logRecordSaved`)
const PUBLISHED = Object.freeze({
  record: 'dataAsset',
  action: 'data-asset-published',
  message: 'Data asset published'
})

async function publishDataAsset(request, h) {
  const { today, dataAsset } = request.app.dataAssetChange
  actionContent(request.payload, 'publications')

  // Every check runs again on the stored data asset, so publishing fails
  // closed whatever the publish page showed (rules, section 8)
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
    // Who and what, the state and the revision, before the body is checked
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

/**
 * Publishing a data asset (API, section 6.1; S11, S26, Q23, Q29): its
 * managers publish a draft, with its `If-Match`, once every publication
 * check passes on the stored data asset; otherwise every outstanding check
 * is refused at once, with 409, and it stays a draft. No one approves it
 * (Q23). On its first publication, today becomes its Acceptance Date,
 * which mustn't be before its Creation Date (A10); publishing it again
 * keeps the first. A missing Data Custodian is a recommendation in
 * `meta.recommendations`. A deprecated or retired data asset can't be
 * published again (409 INVALID_STATE_CHANGE, Q26).
 */
export const publicationRoutes = [publishRoute]
