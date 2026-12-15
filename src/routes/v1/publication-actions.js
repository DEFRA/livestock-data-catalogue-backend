import { httpStatus } from '#/common/constants/http-status.js'
import { logRecordSaved } from '#/common/helpers/logging/record-saved.js'
import { changedMemberNames } from '#/domain/material-changes.js'
import { canManage, permissionsFor, roleActedIn } from '#/domain/permissions.js'
import { actionHistoryEntry } from '#/domain/publication-actions.js'
import { dataAssetChangeResource } from '#/json-api/data-asset-change-resource.js'
import { dataAssetResource } from '#/json-api/data-asset-resource.js'
import { publicationCheckItem } from '#/json-api/publication-checks.js'
import { saveDataAssetAction } from '#/repositories/data-asset-actions.js'
import { newDataAssetChangeId } from '#/repositories/data-asset-changes.js'
import {
  dataAssetResponse,
  databaseOf,
  visibleRelatedDataAssets
} from '#/routes/v1/data-asset-access.js'
import { changeNamesFor } from '#/routes/v1/data-asset-change-names.js'
import { savedItemChange } from '#/routes/v1/data-asset-item-changes.js'
import { includesDataAsset } from '#/routes/v1/publication-action-requests.js'

const ACTION_READ = 'data-asset-action-read'

async function includedDataAsset(request, dataAsset) {
  const { user, today } = request.app.dataAssetChange
  const visibleTargets = await visibleRelatedDataAssets(
    request,
    user,
    dataAsset,
    today
  )

  return dataAssetResource(dataAsset, {
    manages: canManage(user, dataAsset, today),
    today,
    visibleIdentifiers: new Set(visibleTargets.map((t) => t.identifier)),
    permissions: permissionsFor(user, dataAsset, today)
  })
}

async function actionResponse(request, h, { dataAsset, entry, meta }) {
  const names = await changeNamesFor(request, [entry], ACTION_READ)
  const data = dataAssetChangeResource(entry, {
    identifier: dataAsset.identifier,
    names
  })
  const included = includesDataAsset(request.query)
    ? [await includedDataAsset(request, dataAsset)]
    : undefined

  return dataAssetResponse(h, dataAsset, {
    data,
    ...(included && { included }),
    meta: { returnedToDraft: false, ...meta }
  }).code(httpStatus.created)
}

export async function saveAction(
  request,
  h,
  { action, effect, logAs, meta = {} }
) {
  const { user, today, dataAsset, revision } = request.app.dataAssetChange
  const userId = request.auth.credentials.user.id
  const roleCode = roleActedIn(user)
  const now = new Date()
  const entry = {
    id: newDataAssetChangeId(),
    ...actionHistoryEntry(action, effect.recorded, {
      madeBy: { userId, roleCode },
      now
    })
  }

  const { dataAsset: saved } = savedItemChange(
    request,
    await saveDataAssetAction(databaseOf(request), {
      id: dataAsset.id,
      revision,
      set: effect.set,
      relationships: effect.relationships,
      today,
      entries: [entry],
      userId,
      now
    })
  )
  logRecordSaved(request, { ...logAs, roleCode }, dataAsset.identifier, {
    memberNames: changedMemberNames(effect.recorded)
  })

  return actionResponse(request, h, { dataAsset: saved, entry, meta })
}

export function recommendationsMeta(recommendations) {
  return { recommendations: recommendations.map(publicationCheckItem) }
}
