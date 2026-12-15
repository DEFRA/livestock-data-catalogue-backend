import { roles } from '#/common/constants/roles.js'
import { countReturnToDraft } from '#/common/helpers/catalogue-metrics.js'
import { logRecordSaved } from '#/common/helpers/logging/record-saved.js'
import {
  auditedChange,
  changeHistoryEntries
} from '#/domain/data-asset-changes.js'
import { roleActedIn } from '#/domain/permissions.js'
import { revisionMismatchError } from '#/json-api/entity-tags.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'
import { dataAssetOutcomes } from '#/repositories/data-assets.js'
import {
  dataAssetResponse,
  notFoundError
} from '#/routes/v1/data-asset-access.js'

export const MANAGER_ROLES = Object.freeze([
  roles.dataSteward,
  roles.administrator
])

export const NO_EFFECT = Object.freeze({
  material: false,
  returnedToDraft: false
})

const STILL_VISIBLE =
  'Catalogue users can still see this data asset, so it must keep everything it needs to be published'

export function deprecatedMustStayCompleteError(refusals) {
  return jsonApiError(
    refusals.map(({ message, member }) =>
      errorObject('DEPRECATED_MUST_STAY_COMPLETE', {
        detail: `${STILL_VISIBLE}: ${message}`,
        meta: { member }
      })
    )
  )
}

export function savedItemChange(request, { outcome, ...saved }) {
  const errorFor = {
    [dataAssetOutcomes.notFound]: notFoundError,
    [dataAssetOutcomes.revisionMismatch]: () => revisionMismatchError(request)
  }[outcome]

  if (errorFor) {
    throw errorFor()
  }
  return saved
}

export function itemChangeBy(request, effect) {
  const { user, dataAsset, revision, today } = request.app.dataAssetChange
  const userId = request.auth.credentials.user.id
  const now = new Date()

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

export function itemHistoryEntries(recorded, { effect, madeBy, saved }) {
  return changeHistoryEntries(recorded, { effect, madeBy, now: saved.now })
}

export function logItemChangeSaved(request, saved, change, recorded, item) {
  const { dataAsset } = request.app.dataAssetChange
  logRecordSaved(
    request,
    { ...saved, roleCode: change.madeBy.roleCode },
    dataAsset.identifier,
    { ...auditedChange(recorded, change.effect), item }
  )
}

export function itemChangeResponse(h, dataAsset, { effect, data }) {
  return dataAssetResponse(h, dataAsset, {
    ...(data && { data }),
    meta: { returnedToDraft: effect.returnedToDraft }
  })
}

export async function saveItemChange(
  request,
  { effect, recorded, logAs, item, write }
) {
  const change = itemChangeBy(request, effect)
  const { dataAsset } = savedItemChange(
    request,
    await write({
      ...change.saved,
      entries: itemHistoryEntries(recorded, change)
    })
  )

  logItemChangeSaved(request, logAs, change, recorded, item)
  countReturnToDraft(request, effect)
  return dataAsset
}
