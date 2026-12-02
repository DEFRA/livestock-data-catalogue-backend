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

// What every change to an item embedded in a data asset shares (API,
// section 6.2): its distributions and relationships, and later its
// governance assignments and custodians. Each is a change to the data
// asset, made with its `If-Match`, saved with its change history entries
// and audit event, and answered with its new `ETag` and
// `meta.returnedToDraft` (rules, sections 4 and 5; A5, A6).

/** Who can change a data asset's items: its managers (rules, section 2). */
export const MANAGER_ROLES = Object.freeze([
  roles.dataSteward,
  roles.administrator
])

/** What a change that saves nothing (D40) does to the publication state. */
export const NO_EFFECT = Object.freeze({
  material: false,
  returnedToDraft: false
})

const STILL_VISIBLE =
  'Catalogue users can still see this data asset, so it must keep everything it needs to be published'

/**
 * 409 DEPRECATED_MUST_STAY_COMPLETE, with one error for each publication
 * check a change would make a deprecated data asset newly fail, naming the
 * member that fixes it (rules, section 4.2).
 * @param {{ message: string, member: string }[]} refusals
 */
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

/**
 * What a write to a data asset's items saved, or the error for what it
 * found instead: 404 when the data asset has gone, and 412 when someone
 * else saved first.
 * @param {import('@hapi/hapi').Request} request
 * @param {{ outcome: string, dataAsset?: object }} written
 * @returns {{ dataAsset: object }}
 */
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

/**
 * Who saves a change to a data asset's items and when, the revision it's
 * made against, and what it does to the data asset's publication state.
 * @param {import('@hapi/hapi').Request} request after
 *   `assertMayChangeDataAsset`
 * @param {{ material: boolean, returnedToDraft: boolean }} effect from the
 *   one definition of a material change (rules, section 4)
 * @returns {{ effect: object, madeBy: { userId: string, roleCode: string }, saved: object }}
 */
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

/**
 * The change history entries of a change to a data asset's items: none
 * when it isn't material (rules, section 4.1).
 * @param {{ attributeChanges: object[], itemChanges: object[] }} recorded
 * @param {{ effect: object, madeBy: object, saved: { now: Date } }} change
 *   from `itemChangeBy`
 * @returns {object[]}
 */
export function itemHistoryEntries(recorded, { effect, madeBy, saved }) {
  return changeHistoryEntries(recorded, { effect, madeBy, now: saved.now })
}

/**
 * One log line, and one audit event, for a change saved to a data asset's
 * items, with only the data asset's identifier, the item's internal ID
 * and, for a material change, the names of the members it changed
 * (`logRecordSaved`; API, section 9): never the item's name or addresses.
 * @param {import('@hapi/hapi').Request} request
 * @param {{ record: string, action: string, message: string }} saved
 * @param {{ effect: object, madeBy: { roleCode: string } }} change from
 *   `itemChangeBy`
 * @param {{ attributeChanges: object[], itemChanges: object[] }} recorded
 * @param {{ record: string, id: string } | { record: string, id: string }[]} item
 *   the item, by its internal ID, such as `{ record: 'distribution', id }`,
 *   or each item when the change saved more than one
 */
export function logItemChangeSaved(request, saved, change, recorded, item) {
  const { dataAsset } = request.app.dataAssetChange
  logRecordSaved(
    request,
    { ...saved, roleCode: change.madeBy.roleCode },
    dataAsset.identifier,
    { ...auditedChange(recorded, change.effect), item }
  )
}

/**
 * The response to a change to a data asset's items: the data asset's new
 * revision as its `ETag`, and whether the change sent it back to Draft
 * (A5), with the item when it's still there. No item has an address of
 * its own, so there's never a `Location` header (A7).
 * @param {import('@hapi/hapi').ResponseToolkit} h
 * @param {object} dataAsset as saved
 * @param {{ effect: { returnedToDraft: boolean }, data?: object }} answer
 */
export function itemChangeResponse(h, dataAsset, { effect, data }) {
  return dataAssetResponse(h, dataAsset, {
    ...(data && { data }),
    meta: { returnedToDraft: effect.returnedToDraft }
  })
}

/**
 * Saves a change to a data asset's items whose rules have passed (rules,
 * section 5, steps 13 and 14): the write, guarded by the revision, with
 * its change history entries, then one log line and one audit event.
 * @param {import('@hapi/hapi').Request} request after
 *   `assertMayChangeDataAsset`
 * @param {object} change
 * @param {{ material: boolean, returnedToDraft: boolean }} change.effect
 * @param {{ attributeChanges: object[], itemChanges: object[] }} change.recorded
 *   what its change history entry records
 * @param {{ record: string, action: string, message: string }} change.logAs
 * @param {{ record: string, id: string } | { record: string, id: string }[]} change.item
 *   the item, or items, by internal ID, for the log line and audit event
 * @param {(saved: object) => Promise<{ outcome: string, dataAsset?: object }>} change.write
 *   writes it, given who saves it, when, the revision and its entries
 * @returns {Promise<object>} the data asset as saved
 */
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
