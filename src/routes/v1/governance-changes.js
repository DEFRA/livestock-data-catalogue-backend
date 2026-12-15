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

export function governanceChangeOptions(validate) {
  return {
    auth: { access: { scope: everyone } },
    plugins: rateLimitedAs(rateLimitKinds.changes),
    ext: { onPostAuth: { method: assertMayAssignRoles } },
    validate
  }
}

const LIST_FULL_DETAILS = Object.freeze({
  [ASSIGNMENTS]: `A data asset can have up to ${MAX_DATA_ASSET_LIST_ITEMS.governanceAssignments} assignments`,
  [CUSTODIANS]: `A data asset can have up to ${MAX_DATA_ASSET_LIST_ITEMS.custodians} data custodians`
})

const SAME_KEY_AS_WITHDRAWN_DETAIL =
  'This person already had this role from this date, in an assignment that was withdrawn. Choose another date'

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

export function assertNoGovernanceProblem(problem, member) {
  if (problem) {
    throw governanceProblemError(problem, member)
  }
}

export function assertPeriodInOrder(period) {
  if (endsBeforeItStarts(period)) {
    throw dateOrderError([{ member: 'effectiveToDate' }])
  }
}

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
