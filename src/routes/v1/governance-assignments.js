import { httpStatus } from '#/common/constants/http-status.js'
import { changesAnything } from '#/domain/changes.js'
import {
  ASSIGNMENTS,
  addAssignmentProblem,
  assignmentHistoryChanges,
  assignmentPeriodProblem,
  changedPeriod,
  changesToPeriod,
  dataOwnerChangeDateProblems,
  dataOwnerChangeProblem,
  dataOwnerToChange,
  periodChangeKind,
  withChangedItem,
  withGovernanceItems
} from '#/domain/governance.js'
import { assignmentResource } from '#/json-api/data-asset-items.js'
import {
  governanceRoles,
  itemChangeKinds
} from '#/reference-data/internal-codes.js'
import {
  addGovernanceAssignment,
  newGovernanceItemId,
  saveGovernanceAssignments
} from '#/repositories/governance-updates.js'
import { databaseOf, refusedError } from '#/routes/v1/data-asset-access.js'
import {
  itemChangeResponse,
  saveItemChange
} from '#/routes/v1/data-asset-item-changes.js'
import { ADDRESS_PARAMETERS } from '#/routes/v1/data-asset-requests.js'
import {
  assertPeriodInOrder,
  governanceChangeOptions,
  governanceEffectOn,
  governanceProblemError,
  storedGovernanceItem
} from '#/routes/v1/governance-changes.js'
import {
  DATA_OWNER_CHANGE,
  FIXED_RELATIONSHIPS,
  NEW_ASSIGNMENT,
  assertAssignmentReferencesExist,
  assertNewDataOwnerExists,
  dateOrderError,
  dataOwnerChangeFields,
  governanceTypes,
  itemAddressParameters,
  newAssignmentFields,
  periodChangeDocument,
  requestedPeriodChange
} from '#/routes/v1/governance-requests.js'

const DATA_ASSET_ADDRESS = '/v1/data-assets/{dataAssetIdentifier}'
const LIST_ADDRESS = `${DATA_ASSET_ADDRESS}/governance-assignments`

// A change that saves nothing (D40) leaves the publication state as it is
const NO_EFFECT = Object.freeze({ material: false, returnedToDraft: false })

// One line, and one audit event, for each change, with only the data
// asset's identifier, the assignment's ID and the names of the members it
// changed: never the person's name
const RECORD = 'dataAsset'
const ADDED = Object.freeze({
  record: RECORD,
  action: 'governance-assignment-added',
  message: 'Governance assignment added'
})
const CHANGED = Object.freeze({
  record: RECORD,
  action: 'governance-assignment-changed',
  message: 'Governance assignment changed'
})
const DATA_OWNER_CHANGED = Object.freeze({
  record: RECORD,
  action: 'data-owner-changed',
  message: 'Data owner changed'
})

function itemOf({ id }) {
  return { record: 'governanceAssignment', id }
}

function assignmentsOf(dataAsset) {
  return dataAsset[ASSIGNMENTS] ?? []
}

function assertNoProblem(problem) {
  if (problem) {
    throw governanceProblemError(problem, ASSIGNMENTS)
  }
}

function saveAssignments(request, assignments) {
  return (change) =>
    saveGovernanceAssignments(databaseOf(request), { ...change, assignments })
}

async function addAssignment(request, h) {
  const { dataAsset } = request.app.dataAssetChange
  const fields = newAssignmentFields(request.payload)
  await assertAssignmentReferencesExist(
    request.db,
    fields,
    request.payload.data.relationships
  )
  assertPeriodInOrder(fields)

  const added = { id: newGovernanceItemId(), ...fields }
  assertNoProblem(addAssignmentProblem(dataAsset, added))

  const effect = governanceEffectOn(
    request,
    withGovernanceItems(dataAsset, ASSIGNMENTS, [
      ...assignmentsOf(dataAsset),
      added
    ])
  )
  const saved = await saveItemChange(request, {
    effect,
    recorded: assignmentHistoryChanges(itemChangeKinds.added, added),
    logAs: ADDED,
    item: itemOf(added),
    write: (change) =>
      addGovernanceAssignment(databaseOf(request), {
        ...change,
        assignment: added
      })
  })

  return itemChangeResponse(h, saved, {
    effect,
    data: assignmentResource(added)
  }).code(httpStatus.created)
}

async function changeAssignment(request, h) {
  const { dataAsset } = request.app.dataAssetChange
  const stored = storedGovernanceItem(
    request,
    ASSIGNMENTS,
    request.params.assignmentId
  )
  const changes = changesToPeriod(
    stored,
    requestedPeriodChange(request.payload, {
      type: governanceTypes.assignments,
      id: stored.id
    })
  )

  // Saving the values it already has changes nothing (D40)
  if (!changesAnything(changes)) {
    return itemChangeResponse(h, dataAsset, {
      effect: NO_EFFECT,
      data: assignmentResource(stored)
    })
  }

  const changed = changedPeriod(stored, changes)
  assertPeriodInOrder(changed)
  assertNoProblem(assignmentPeriodProblem(assignmentsOf(dataAsset), changed))

  const after = withChangedItem(dataAsset, ASSIGNMENTS, changed)
  const effect = governanceEffectOn(request, after)
  const saved = await saveItemChange(request, {
    effect,
    recorded: assignmentHistoryChanges(periodChangeKind(changes), stored, {
      changes
    }),
    logAs: CHANGED,
    item: itemOf(stored),
    write: saveAssignments(request, after[ASSIGNMENTS])
  })

  return itemChangeResponse(h, saved, {
    effect,
    data: assignmentResource(changed)
  })
}

// The current Data Owner ended and the new one added: both history items
function dataOwnerChangeRecorded(current, { ended, added }) {
  const endedItem = assignmentHistoryChanges(itemChangeKinds.changed, current, {
    changes: { set: { effectiveToDate: ended.effectiveToDate } }
  })
  const addedItem = assignmentHistoryChanges(itemChangeKinds.added, added)

  return {
    attributeChanges: [],
    itemChanges: [...endedItem.itemChanges, ...addedItem.itemChanges]
  }
}

// The rules, section 5, in order: a current Data Owner with no end date
// to change (D39), the new Data Owner registered (step 7), the dates in
// order (step 9), then the new period, room in the list and, on a
// deprecated data asset, no gap (step 10)
async function checkedDataOwnerChange(request) {
  const { dataAsset, today } = request.app.dataAssetChange
  const fields = dataOwnerChangeFields(request.payload)
  const current = dataOwnerToChange(dataAsset, { today })

  if (!current) {
    throw refusedError('NO_CURRENT_DATA_OWNER')
  }
  await assertNewDataOwnerExists(
    request.db,
    fields,
    request.payload.data.relationships
  )
  const dateProblems = dataOwnerChangeDateProblems(current, fields)
  if (dateProblems.length > 0) {
    throw dateOrderError(dateProblems)
  }

  const change = {
    ended: { ...current, effectiveToDate: fields.endDate },
    added: {
      id: newGovernanceItemId(),
      personId: fields.personId,
      governanceRoleCode: governanceRoles.dataOwner,
      effectiveFromDate: fields.startDate
    }
  }
  assertNoProblem(dataOwnerChangeProblem(dataAsset, change))

  return { current, ...change }
}

async function changeDataOwner(request, h) {
  const { dataAsset } = request.app.dataAssetChange
  const { current, ended, added } = await checkedDataOwnerChange(request)
  const after = withGovernanceItems(dataAsset, ASSIGNMENTS, [
    ...withChangedItem(dataAsset, ASSIGNMENTS, ended)[ASSIGNMENTS],
    added
  ])

  const effect = governanceEffectOn(request, after)
  const saved = await saveItemChange(request, {
    effect,
    recorded: dataOwnerChangeRecorded(current, { ended, added }),
    logAs: DATA_OWNER_CHANGED,
    // Both assignments, so the audit stream alone shows whose ended
    item: [
      itemOf(added),
      { record: 'endedGovernanceAssignment', id: ended.id }
    ],
    write: saveAssignments(request, after[ASSIGNMENTS])
  })

  return itemChangeResponse(h, saved, {
    effect,
    data: assignmentResource(added)
  }).code(httpStatus.created)
}

const addRoute = {
  method: 'POST',
  path: LIST_ADDRESS,
  options: governanceChangeOptions({
    params: ADDRESS_PARAMETERS,
    payload: NEW_ASSIGNMENT
  }),
  handler: addAssignment
}

const changeRoute = {
  method: 'PATCH',
  path: `${LIST_ADDRESS}/{assignmentId}`,
  options: governanceChangeOptions({
    params: itemAddressParameters('assignmentId'),
    payload: periodChangeDocument(FIXED_RELATIONSHIPS.assignments)
  }),
  handler: changeAssignment
}

const dataOwnerChangeRoute = {
  method: 'POST',
  path: `${DATA_ASSET_ADDRESS}/data-owner-changes`,
  options: governanceChangeOptions({
    params: ADDRESS_PARAMETERS,
    payload: DATA_OWNER_CHANGE
  }),
  handler: changeDataOwner
}

/**
 * A data asset's Data Owners and Data Stewards (API, section 6.2; S17,
 * Q24, BQ13, D39). Only a catalogue administrator adds one, ends or
 * re-dates one, withdraws a mistaken one, or changes the Data Owner in
 * one step, with the data asset's `If-Match`; a data steward is told to
 * ask one. Nothing is ever deleted. Every change is material, so a
 * published data asset goes back to Draft, and every response says so in
 * `meta.returnedToDraft` (A5). A deprecated data asset must keep exactly 1
 * Data Owner and at least 1 Data Steward on every day from today on
 * (BQ26).
 */
export const governanceAssignmentRoutes = [
  addRoute,
  changeRoute,
  dataOwnerChangeRoute
]
