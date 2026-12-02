import { retirementOf } from '#/domain/publication-actions.js'
import {
  mayRecordDeletionDate,
  publicationActions,
  stateChangeRefusal
} from '#/domain/publication-states.js'
import { rateLimitKinds, rateLimitedAs } from '#/plugins/rate-limit.js'
import { businessDateFromText } from '#/repositories/business-dates.js'
import {
  assertMayTakeAction,
  refusedError
} from '#/routes/v1/data-asset-access.js'
import { MANAGER_ROLES } from '#/routes/v1/data-asset-item-changes.js'
import { ADDRESS_PARAMETERS } from '#/routes/v1/data-asset-requests.js'
import {
  ACTION_QUERY,
  DELETION_DATE,
  RETIREMENT,
  actionContent
} from '#/routes/v1/publication-action-requests.js'
import { saveAction } from '#/routes/v1/publication-actions.js'

const RETIRE = publicationActions.retire

// One line, and one audit event, for each data asset retired, with only
// its identifier and the members it changed (`logRecordSaved`)
const RETIRED = Object.freeze({
  record: 'dataAsset',
  action: 'data-asset-retired',
  message: 'Data asset retired'
})

const DELETION_DATE_FOR_A_DRAFT =
  'A draft is retired without a Deletion Date, because catalogue users never saw its data'

// The rules, section 5.3: only retiring a published or deprecated data
// asset records the Deletion Date, so one sent for a draft gets 403
// READ_ONLY
function requestedDeletionDate(request) {
  const { dataAsset } = request.app.dataAssetChange
  const { attributes } = actionContent(request.payload, 'retirements')
  const text = attributes[DELETION_DATE]

  if (text === undefined) {
    return undefined
  }
  if (!mayRecordDeletionDate(dataAsset.publicationStateCode)) {
    throw refusedError('READ_ONLY', {
      detail: DELETION_DATE_FOR_A_DRAFT,
      source: { pointer: `/data/attributes/${DELETION_DATE}` }
    })
  }
  return businessDateFromText(text)
}

function retireDataAsset(request, h) {
  const { dataAsset } = request.app.dataAssetChange
  const deletionDate = requestedDeletionDate(request)

  return saveAction(request, h, {
    action: RETIRE,
    effect: retirementOf(dataAsset, { deletionDate }),
    logAs: RETIRED
  })
}

const retireRoute = {
  method: 'POST',
  path: '/v1/data-assets/{dataAssetIdentifier}/retirements',
  options: {
    auth: { access: { scope: MANAGER_ROLES } },
    plugins: rateLimitedAs(rateLimitKinds.changes),
    // Who and what, the state and the revision, before the body is checked
    ext: {
      onPostAuth: {
        method: assertMayTakeAction((state) =>
          stateChangeRefusal(RETIRE, state)
        )
      }
    },
    validate: {
      params: ADDRESS_PARAMETERS,
      query: ACTION_QUERY,
      payload: RETIREMENT
    }
  },
  handler: retireDataAsset
}

/**
 * Retiring a data asset (API, section 6.1; S06, S11, Q22): its managers
 * retire a draft, published or deprecated data asset, with its
 * `If-Match`, and catalogue users no longer see it. A draft is retired
 * with no checks; a published or deprecated one can record the date its
 * data was deleted (`deletionDate`). A retired data asset can't change
 * again (409 INVALID_STATE_CHANGE).
 */
export const retirementRoutes = [retireRoute]
