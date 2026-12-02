import { httpStatus } from '#/common/constants/http-status.js'
import { MAX_DATA_ASSET_LIST_ITEMS } from '#/common/constants/limits.js'
import { changesAnything } from '#/domain/changes.js'
import {
  DISTRIBUTIONS,
  addDistributionProblem,
  changedDistribution,
  changesToDistribution,
  distributionChangeEffect,
  distributionHistoryChanges,
  distributionProblems,
  isDistributionNameInUse,
  mayAddDistribution,
  withDistributions
} from '#/domain/distributions.js'
import { changeContent } from '#/json-api/changed-resource.js'
import { distributionResource } from '#/json-api/data-asset-items.js'
import { newResourceContent } from '#/json-api/new-resource.js'
import { rateLimitKinds, rateLimitedAs } from '#/plugins/rate-limit.js'
import { itemChangeKinds } from '#/reference-data/internal-codes.js'
import {
  addDistribution,
  changeDistribution,
  newDistributionId,
  removeDistribution
} from '#/repositories/distribution-updates.js'
import {
  assertMayChangeDataAsset,
  databaseOf,
  notFoundError,
  refusedError
} from '#/routes/v1/data-asset-access.js'
import {
  MANAGER_ROLES,
  deprecatedMustStayCompleteError,
  itemChangeResponse,
  saveItemChange
} from '#/routes/v1/data-asset-item-changes.js'
import { ADDRESS_PARAMETERS } from '#/routes/v1/data-asset-requests.js'
import {
  DISTRIBUTION_ADDRESS_PARAMETERS,
  DISTRIBUTION_CHANGE,
  NEW_DISTRIBUTION,
  assertDistributionReferencesExist,
  newDistributionFields,
  requestedDistributionFields
} from '#/routes/v1/distribution-requests.js'

const LIST_ADDRESS = '/v1/data-assets/{dataAssetIdentifier}/distributions'
const DISTRIBUTION_ADDRESS = `${LIST_ADDRESS}/{distributionId}`
const NAME_POINTER = '/data/attributes/name'

// A change that saves nothing (D40) leaves the publication state as it is
const NO_EFFECT = Object.freeze({ material: false, returnedToDraft: false })

// Every change at these addresses: its managers only, rate-limited as a
// change, and who and what, the state and the revision checked before the
// body (rules, section 5, steps 1 to 3)
function changeOptions(validate) {
  return {
    auth: { access: { scope: MANAGER_ROLES } },
    plugins: rateLimitedAs(rateLimitKinds.changes),
    ext: { onPostAuth: { method: assertMayChangeDataAsset } },
    validate
  }
}

// One line, and one audit event, for each distribution added, changed or
// removed, with only the data asset's identifier, the distribution's ID
// and the names of the members it changed: never the distribution's name
// or addresses
const RECORD = 'dataAsset'
const ADDED = Object.freeze({
  record: RECORD,
  action: 'distribution-added',
  message: 'Distribution added'
})
const CHANGED = Object.freeze({
  record: RECORD,
  action: 'distribution-changed',
  message: 'Distribution changed'
})
const REMOVED = Object.freeze({
  record: RECORD,
  action: 'distribution-removed',
  message: 'Distribution removed'
})

function itemOf({ id }) {
  return { record: 'distribution', id }
}

function nameInUseError() {
  return refusedError('DISTRIBUTION_NAME_IN_USE', {
    source: { pointer: NAME_POINTER }
  })
}

// The rules, section 5, steps 8 and 10: its name isn't another of the
// data asset's distributions', ignoring case (S18), and the list has room
// (A8)
function assertMayBeAdded(dataAsset, distribution) {
  const problem = addDistributionProblem(dataAsset, distribution)

  if (problem === distributionProblems.nameInUse) {
    throw nameInUseError()
  }
  if (problem === distributionProblems.listFull) {
    throw refusedError('LIST_FULL', {
      detail: `A data asset can have up to ${MAX_DATA_ASSET_LIST_ITEMS.distributions} distributions`
    })
  }
}

// The rules, section 5, step 12: every change to a distribution is
// material, and a deprecated data asset must stay complete (rules,
// sections 4.1 and 4.2)
function effectOn(request, after) {
  const { dataAsset, today } = request.app.dataAssetChange
  const effect = distributionChangeEffect(dataAsset, after, { today })

  if (effect.refusals) {
    throw deprecatedMustStayCompleteError(effect.refusals)
  }
  return effect
}

// The distribution in the address, looked up only inside its data asset:
// one from another data asset gets 404
function storedDistribution(request) {
  const { dataAsset } = request.app.dataAssetChange
  const found = (dataAsset.distributions ?? []).find(
    ({ id }) => id === request.params.distributionId
  )

  if (!found) {
    throw notFoundError()
  }
  return found
}

async function addNewDistribution(request, h) {
  const { dataAsset } = request.app.dataAssetChange
  const { attributes, relationships } = newResourceContent(
    request.payload,
    DISTRIBUTIONS
  )

  // A deprecated data asset can't gain a distribution (follow-up (d),
  // BQ14). No request can change that, so it's checked before the
  // references and the name, and the user isn't asked to fix values that
  // could never be saved. The rules (section 4.2) list it with the
  // deprecated checks of step 12
  if (!mayAddDistribution(dataAsset)) {
    throw refusedError('DEPRECATED_CANNOT_ADD_DISTRIBUTION')
  }

  const fields = newDistributionFields(
    requestedDistributionFields({ attributes, relationships })
  )
  await assertDistributionReferencesExist(request.db, fields, relationships)
  assertMayBeAdded(dataAsset, fields)

  const added = { id: newDistributionId(), ...fields }
  const effect = effectOn(
    request,
    withDistributions(dataAsset, [...(dataAsset.distributions ?? []), added])
  )
  const saved = await saveItemChange(request, {
    effect,
    recorded: distributionHistoryChanges(itemChangeKinds.added, added),
    logAs: ADDED,
    item: itemOf(added),
    write: (change) =>
      addDistribution(databaseOf(request), { ...change, distribution: added })
  })

  return itemChangeResponse(h, saved, {
    effect,
    data: distributionResource(added)
  }).code(httpStatus.created)
}

async function changeOneDistribution(request, h) {
  const { dataAsset } = request.app.dataAssetChange
  const stored = storedDistribution(request)
  const { attributes, relationships } = changeContent(request.payload, {
    type: DISTRIBUTIONS,
    id: stored.id
  })
  const changes = changesToDistribution(
    stored,
    requestedDistributionFields({ attributes, relationships })
  )

  // Saving the values it already has changes nothing (D40)
  if (!changesAnything(changes)) {
    return itemChangeResponse(h, dataAsset, {
      effect: NO_EFFECT,
      data: distributionResource(stored)
    })
  }

  await assertDistributionReferencesExist(
    request.db,
    changes.set,
    relationships
  )
  if (
    changes.set.name !== undefined &&
    isDistributionNameInUse(dataAsset, changes.set.name, {
      exceptId: stored.id
    })
  ) {
    throw nameInUseError()
  }

  const changed = changedDistribution(stored, changes)
  const after = withDistributions(
    dataAsset,
    dataAsset.distributions.map((item) =>
      item.id === stored.id ? changed : item
    )
  )
  const effect = effectOn(request, after)
  const saved = await saveItemChange(request, {
    effect,
    recorded: distributionHistoryChanges(itemChangeKinds.changed, stored, {
      changes
    }),
    logAs: CHANGED,
    item: itemOf(stored),
    write: (change) =>
      changeDistribution(databaseOf(request), {
        ...change,
        distributions: after.distributions
      })
  })

  return itemChangeResponse(h, saved, {
    effect,
    data: distributionResource(changed)
  })
}

async function removeOneDistribution(request, h) {
  const { dataAsset } = request.app.dataAssetChange
  const stored = storedDistribution(request)
  const effect = effectOn(
    request,
    withDistributions(
      dataAsset,
      dataAsset.distributions.filter(({ id }) => id !== stored.id)
    )
  )
  const saved = await saveItemChange(request, {
    effect,
    recorded: distributionHistoryChanges(itemChangeKinds.removed, stored),
    logAs: REMOVED,
    item: itemOf(stored),
    write: (change) =>
      removeDistribution(databaseOf(request), {
        ...change,
        distributionId: stored.id
      })
  })

  // A change inside a data asset, so 200 with `meta`, not 204 (A5)
  return itemChangeResponse(h, saved, { effect })
}

const addRoute = {
  method: 'POST',
  path: LIST_ADDRESS,
  options: changeOptions({
    params: ADDRESS_PARAMETERS,
    payload: NEW_DISTRIBUTION
  }),
  handler: addNewDistribution
}

const changeRoute = {
  method: 'PATCH',
  path: DISTRIBUTION_ADDRESS,
  options: changeOptions({
    params: DISTRIBUTION_ADDRESS_PARAMETERS,
    payload: DISTRIBUTION_CHANGE
  }),
  handler: changeOneDistribution
}

const removeRoute = {
  method: 'DELETE',
  path: DISTRIBUTION_ADDRESS,
  options: changeOptions({ params: DISTRIBUTION_ADDRESS_PARAMETERS }),
  handler: removeOneDistribution
}

/**
 * A data asset's distributions: how users get its data (API, section 6.2;
 * S18 to S24, Q27). Its managers add, change and remove them with the data
 * asset's `If-Match`. Only a name is needed to save; the publication
 * checks need the rest. Every change to a distribution is material, so a
 * published data asset goes back to Draft (Q28, Q41), and every response
 * says so in `meta.returnedToDraft` (A5). A deprecated data asset can't
 * gain a distribution (BQ14), and can't lose its only one or be left
 * failing a publication check (Q42); a retired one can't change. An event
 * stream whose type changes loses its broker reference and topic name
 * (A2, REG-BR-019).
 */
export const distributionRoutes = [addRoute, changeRoute, removeRoute]
