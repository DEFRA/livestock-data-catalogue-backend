import { httpStatus } from '#/common/constants/http-status.js'
import { changesAnything } from '#/domain/changes.js'
import {
  CUSTODIANS,
  addCustodianProblem,
  changedPeriod,
  changesToPeriod,
  custodianHistoryChanges,
  periodChangeKind,
  withChangedItem,
  withGovernanceItems
} from '#/domain/governance.js'
import { custodianResource } from '#/json-api/data-asset-items.js'
import { itemChangeKinds } from '#/reference-data/internal-codes.js'
import {
  addCustodian,
  newGovernanceItemId,
  saveCustodians
} from '#/repositories/governance-updates.js'
import { databaseOf } from '#/routes/v1/data-asset-access.js'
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
  FIXED_RELATIONSHIPS,
  NEW_CUSTODIAN,
  assertCustodianOrganisationExists,
  governanceTypes,
  itemAddressParameters,
  newCustodianFields,
  periodChangeDocument,
  requestedPeriodChange
} from '#/routes/v1/governance-requests.js'

const LIST_ADDRESS = '/v1/data-assets/{dataAssetIdentifier}/custodians'

// A change that saves nothing (D40) leaves the publication state as it is
const NO_EFFECT = Object.freeze({ material: false, returnedToDraft: false })

// One line, and one audit event, for each change, with only the data
// asset's identifier, the custodianship's ID and the names of the members
// it changed
const RECORD = 'dataAsset'
const ADDED = Object.freeze({
  record: RECORD,
  action: 'data-custodian-added',
  message: 'Data custodian added'
})
const CHANGED = Object.freeze({
  record: RECORD,
  action: 'data-custodian-changed',
  message: 'Data custodian changed'
})

function itemOf({ id }) {
  return { record: 'dataCustodian', id }
}

async function addNewCustodian(request, h) {
  const { dataAsset } = request.app.dataAssetChange
  const fields = newCustodianFields(request.payload)
  await assertCustodianOrganisationExists(
    request.db,
    fields,
    request.payload.data.relationships
  )
  assertPeriodInOrder(fields)

  const added = { id: newGovernanceItemId(), ...fields }
  const problem = addCustodianProblem(dataAsset, added)
  if (problem) {
    throw governanceProblemError(problem, CUSTODIANS)
  }

  const effect = governanceEffectOn(
    request,
    withGovernanceItems(dataAsset, CUSTODIANS, [
      ...(dataAsset[CUSTODIANS] ?? []),
      added
    ])
  )
  const saved = await saveItemChange(request, {
    effect,
    recorded: custodianHistoryChanges(itemChangeKinds.added, added),
    logAs: ADDED,
    item: itemOf(added),
    write: (change) =>
      addCustodian(databaseOf(request), { ...change, custodian: added })
  })

  return itemChangeResponse(h, saved, {
    effect,
    data: custodianResource(added)
  }).code(httpStatus.created)
}

async function changeOneCustodian(request, h) {
  const { dataAsset } = request.app.dataAssetChange
  const stored = storedGovernanceItem(
    request,
    CUSTODIANS,
    request.params.custodianId
  )
  const changes = changesToPeriod(
    stored,
    requestedPeriodChange(request.payload, {
      type: governanceTypes.custodians,
      id: stored.id
    })
  )

  // Saving the values it already has changes nothing (D40)
  if (!changesAnything(changes)) {
    return itemChangeResponse(h, dataAsset, {
      effect: NO_EFFECT,
      data: custodianResource(stored)
    })
  }

  const changed = changedPeriod(stored, changes)
  assertPeriodInOrder(changed)

  const after = withChangedItem(dataAsset, CUSTODIANS, changed)
  const effect = governanceEffectOn(request, after)
  const saved = await saveItemChange(request, {
    effect,
    recorded: custodianHistoryChanges(periodChangeKind(changes), stored, {
      changes
    }),
    logAs: CHANGED,
    item: itemOf(stored),
    write: (change) =>
      saveCustodians(databaseOf(request), {
        ...change,
        custodians: after[CUSTODIANS]
      })
  })

  return itemChangeResponse(h, saved, {
    effect,
    data: custodianResource(changed)
  })
}

const addRoute = {
  method: 'POST',
  path: LIST_ADDRESS,
  options: governanceChangeOptions({
    params: ADDRESS_PARAMETERS,
    payload: NEW_CUSTODIAN
  }),
  handler: addNewCustodian
}

const changeRoute = {
  method: 'PATCH',
  path: `${LIST_ADDRESS}/{custodianId}`,
  options: governanceChangeOptions({
    params: itemAddressParameters('custodianId'),
    payload: periodChangeDocument(FIXED_RELATIONSHIPS.custodians)
  }),
  handler: changeOneCustodian
}

/**
 * A data asset's Data Custodians: the organisations responsible for
 * making it available (API, section 6.2; S17, BQ13). Only a catalogue
 * administrator adds one, ends or re-dates one, or withdraws a mistaken
 * one, with the data asset's `If-Match`; a data steward is told to ask
 * one. Several can be current together, and nothing is ever deleted.
 * Every change is material, so a published data asset goes back to
 * Draft, and every response says so in `meta.returnedToDraft` (A5). A
 * missing Data Custodian is a recommendation when publishing, not a
 * blocker (S26).
 */
export const custodianRoutes = [addRoute, changeRoute]
