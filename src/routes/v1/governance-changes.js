import { MAX_DATA_ASSET_LIST_ITEMS } from '#/common/constants/limits.js'
import { everyone } from '#/common/constants/roles.js'
import {
  ASSIGNMENTS,
  CUSTODIANS,
  endsBeforeItStarts,
  governanceChangeEffect,
  governanceItems,
  governanceProblems
} from '#/domain/governance.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'
import { rateLimitKinds, rateLimitedAs } from '#/plugins/rate-limit.js'
import {
  assertMayAssignRoles,
  notFoundError,
  refusedError
} from '#/routes/v1/data-asset-access.js'
import { deprecatedMustStayCompleteError } from '#/routes/v1/data-asset-item-changes.js'
import { dateOrderError } from '#/routes/v1/governance-requests.js'

// What every change to a data asset's Data Owners, Data Stewards and Data
// Custodians shares (API, section 6.2; rules, sections 4, 5 and 6): only a
// catalogue administrator makes it, with the data asset's `If-Match`, and
// it's refused with the governance rules' own codes.

/**
 * The route options of every governance change: any catalogue role
 * reaches the handler's checks, so a data steward is told to ask a
 * catalogue administrator (ASK_CATALOGUE_ADMINISTRATOR) rather than
 * refused without a reason; it's rate-limited as a change; and who and
 * what, the state and the revision are checked before the body (rules,
 * section 5, steps 1 to 3).
 * @param {object} validate Hapi's `validate` options
 * @returns {object}
 */
export function governanceChangeOptions(validate) {
  return {
    auth: { access: { scope: everyone } },
    plugins: rateLimitedAs(rateLimitKinds.changes),
    ext: { onPostAuth: { method: assertMayAssignRoles } },
    validate
  }
}

// What a full list says, with its live limit (A8)
const LIST_FULL_DETAILS = Object.freeze({
  [ASSIGNMENTS]: `A data asset can have up to ${MAX_DATA_ASSET_LIST_ITEMS.governanceAssignments} assignments`,
  [CUSTODIANS]: `A data asset can have up to ${MAX_DATA_ASSET_LIST_ITEMS.custodians} data custodians`
})

// The person, role and start date are an assignment's key, also when it
// was withdrawn (data model, section 3.1.2)
const SAME_KEY_AS_WITHDRAWN_DETAIL =
  'This person already had this role from this date, in an assignment that was withdrawn. Choose another date'

/**
 * The error for a problem the governance rules found (rules, section 6).
 * @param {string} problem one of `governanceProblems`
 * @param {string} member `ASSIGNMENTS` or `CUSTODIANS`: the list it's in
 */
export function governanceProblemError(problem, member) {
  if (problem === governanceProblems.listFull) {
    return refusedError(problem, { detail: LIST_FULL_DETAILS[member] })
  }
  if (problem === governanceProblems.sameKeyAsWithdrawn) {
    return refusedError(governanceProblems.assignmentOverlap, {
      detail: SAME_KEY_AS_WITHDRAWN_DETAIL
    })
  }
  return refusedError(problem)
}

/**
 * Refuses a governance change the rules found a problem with, if they did.
 * @param {string | null} problem one of `governanceProblems`, or `null`
 * @param {string} member `ASSIGNMENTS` or `CUSTODIANS`: the list it's in
 */
export function assertNoGovernanceProblem(problem, member) {
  if (problem) {
    throw governanceProblemError(problem, member)
  }
}

/**
 * Checks a period doesn't end before it starts (422 DATE_ORDER, S17).
 * @param {{ effectiveFromDate: Date, effectiveToDate?: Date }} period
 */
export function assertPeriodInOrder(period) {
  if (endsBeforeItStarts(period)) {
    throw dateOrderError([{ member: 'effectiveToDate' }])
  }
}

/**
 * The assignment or custodianship in the address, looked up only inside
 * its data asset: one from another data asset gets 404.
 * @param {import('@hapi/hapi').Request} request after
 *   `assertMayAssignRoles`
 * @param {string} member `ASSIGNMENTS` or `CUSTODIANS`
 * @param {string} id its internal ID, from the address
 * @returns {object}
 */
export function storedGovernanceItem(request, member, id) {
  const { dataAsset } = request.app.dataAssetChange
  const found = governanceItems(dataAsset, member).find(
    (item) => item.id === id
  )

  if (!found) {
    throw notFoundError()
  }
  return found
}

/**
 * What a governance change does to the data asset's publication state
 * (rules, sections 4.1 and 4.2): it's material, and on a deprecated data
 * asset it's refused if it would leave a day from today on without
 * exactly 1 Data Owner and at least 1 Data Steward (BQ26), with the
 * governance codes, or newly fail any other publication check.
 * @param {import('@hapi/hapi').Request} request after
 *   `assertMayAssignRoles`
 * @param {Record<string, unknown>} after the data asset after the change
 * @returns {{ material: boolean, returnedToDraft: boolean }}
 */
export function governanceEffectOn(request, after) {
  const { dataAsset, today } = request.app.dataAssetChange
  const effect = governanceChangeEffect(dataAsset, after, { today })

  if (effect.governanceRefusals) {
    throw jsonApiError(
      effect.governanceRefusals.map((code) => errorObject(code))
    )
  }
  if (effect.refusals) {
    throw deprecatedMustStayCompleteError(effect.refusals)
  }
  return effect
}
