import { countReturnToDraft } from '#/common/helpers/catalogue-metrics.js'
import { logRecordSaved } from '#/common/helpers/logging/record-saved.js'
import { collectionNames } from '#/database/collection-names.js'
import { changesAnything } from '#/domain/changes.js'
import {
  auditedChange,
  changeHistoryEntries,
  changedDataAsset,
  changesSearchWords,
  changesToDataAsset,
  dateOrderProblems,
  historyChanges,
  publicationStateEffect
} from '#/domain/data-asset-changes.js'
import { canManage, permissionsFor, roleActedIn } from '#/domain/permissions.js'
import { searchWordsOf } from '#/domain/search-words.js'
import { dataAssetResource } from '#/json-api/data-asset-resource.js'
import { revisionMismatchError } from '#/json-api/entity-tags.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'
import { rateLimitKinds, rateLimitedAs } from '#/plugins/rate-limit.js'
import { publicationStates } from '#/reference-data/internal-codes.js'
import { changeDataAsset } from '#/repositories/data-asset-updates.js'
import {
  dataAssetOutcomes,
  isTitleNameInUse
} from '#/repositories/data-assets.js'
import { findSupportingRecords } from '#/repositories/supporting-records.js'
import {
  assertMayChangeDataAsset,
  dataAssetResponse,
  databaseOf,
  notFoundError,
  refusedError,
  visibleRelatedDataAssets
} from '#/routes/v1/data-asset-access.js'
import {
  MANAGER_ROLES,
  deprecatedMustStayCompleteError
} from '#/routes/v1/data-asset-item-changes.js'
import {
  DATA_ASSET_CHANGE,
  dataAssetChangeContent,
  requestedDataAssetFields
} from '#/routes/v1/data-asset-change-requests.js'
import { assertReferencesExist } from '#/routes/v1/data-asset-references.js'
import {
  ADDRESS_PARAMETERS,
  TITLE_NAME_POINTER
} from '#/routes/v1/data-asset-requests.js'

const DATA_ASSET_ADDRESS = '/v1/data-assets/{dataAssetIdentifier}'

const CHANGED = Object.freeze({
  record: 'dataAsset',
  action: 'data-asset-changed',
  message: 'Data asset changed'
})

function attributePointer(member) {
  return `/data/attributes/${member}`
}

function titleNameInUseError() {
  return refusedError('TITLE_NAME_IN_USE', {
    source: { pointer: TITLE_NAME_POINTER }
  })
}

async function assertTitleNameFree(db, stored, { set }) {
  if (
    set.titleName !== undefined &&
    (await isTitleNameInUse(db, set.titleName, {
      exceptIdentifier: stored.identifier
    }))
  ) {
    throw titleNameInUseError()
  }
}

function assertDatesInOrder(stored, changes) {
  const problems = dateOrderProblems(stored, changes)

  if (problems.length > 0) {
    throw jsonApiError(
      problems.map(({ member, message }) =>
        errorObject('DATE_ORDER', {
          detail: message,
          source: { pointer: attributePointer(member) }
        })
      )
    )
  }
}

async function namesOf(db, keywordIds) {
  const keywords =
    keywordIds.length > 0
      ? await findSupportingRecords(db, collectionNames.keywords, keywordIds)
      : []
  return keywords.map(({ id, name }) => [id, name])
}

function keywordIdsToName(stored, after, { changes, setKeywords }) {
  const afterIds = after.keywordIds ?? []

  if (setKeywords !== undefined || changes.unset.includes('keywordIds')) {
    return (stored.keywordIds ?? []).filter((id) => !afterIds.includes(id))
  }
  return changesSearchWords(changes) ? afterIds : []
}

async function keywordNamesFor(db, { stored, after, changes, setKeywords }) {
  const read = await namesOf(
    db,
    keywordIdsToName(stored, after, { changes, setKeywords })
  )

  return new Map([
    ...(setKeywords ?? []).map(({ id, name }) => [id, name]),
    ...read
  ])
}

function stampedFields(after, { changes, effect, keywordNames }) {
  return {
    ...changes.set,
    ...(changesSearchWords(changes) &&
      searchWordsOf({
        titleName: after.titleName,
        description: after.description,
        keywordNames: (after.keywordIds ?? [])
          .filter((id) => keywordNames.has(id))
          .map((id) => keywordNames.get(id))
      })),
    ...(effect.returnedToDraft && {
      publicationStateCode: publicationStates.draft
    })
  }
}

function savedDataAsset(request, { outcome, dataAsset }) {
  const errorFor = {
    [dataAssetOutcomes.notFound]: notFoundError,
    [dataAssetOutcomes.revisionMismatch]: () => revisionMismatchError(request),
    [dataAssetOutcomes.titleNameInUse]: titleNameInUseError
  }[outcome]

  if (errorFor) {
    throw errorFor()
  }
  return dataAsset
}

async function changedDataAssetResponse(request, h, dataAsset, outcome) {
  const { user, today, returnedToDraft } = outcome
  const visibleTargets = await visibleRelatedDataAssets(
    request,
    user,
    dataAsset,
    today
  )
  const view = {
    manages: canManage(user, dataAsset, today),
    today,
    visibleIdentifiers: new Set(visibleTargets.map((t) => t.identifier)),
    permissions: permissionsFor(user, dataAsset, today)
  }

  return dataAssetResponse(h, dataAsset, {
    data: dataAssetResource(dataAsset, view),
    meta: { returnedToDraft }
  })
}

async function checkedChange(request, { stored, changes, relationships }) {
  const { today } = request.app.dataAssetChange
  const { keywords } = await assertReferencesExist(
    request.db,
    changes.set,
    relationships
  )
  await assertTitleNameFree(request.db, stored, changes)
  assertDatesInOrder(stored, changes)

  const effect = publicationStateEffect(stored, changes, { today })
  if (effect.refusals) {
    throw deprecatedMustStayCompleteError(effect.refusals)
  }

  return {
    effect,
    setKeywords: changes.set.keywordIds === undefined ? undefined : keywords
  }
}

async function saveChange(request, { stored, changes, effect, setKeywords }) {
  const { user, today, revision } = request.app.dataAssetChange
  const after = changedDataAsset(stored, changes)
  const keywordNames = await keywordNamesFor(request.db, {
    stored,
    after,
    changes,
    setKeywords
  })
  const recorded = historyChanges(stored, changes, { keywordNames })
  const roleCode = roleActedIn(user)
  const userId = request.auth.credentials.user.id
  const now = new Date()

  const dataAsset = savedDataAsset(
    request,
    await changeDataAsset(databaseOf(request), {
      id: stored.id,
      revision,
      set: stampedFields(after, { changes, effect, keywordNames }),
      unset: changes.unset,
      today,
      entries: changeHistoryEntries(recorded, {
        effect,
        madeBy: { userId, roleCode },
        now
      }),
      userId,
      now
    })
  )

  logRecordSaved(
    request,
    { ...CHANGED, roleCode },
    stored.identifier,
    auditedChange(recorded, effect)
  )
  countReturnToDraft(request, effect)
  return dataAsset
}

async function changeDataAssetDetails(request, h) {
  const { user, today, dataAsset: stored } = request.app.dataAssetChange
  const { relationships, ...content } = dataAssetChangeContent(
    request.payload,
    stored.identifier
  )
  const changes = changesToDataAsset(
    stored,
    requestedDataAssetFields({ ...content, relationships })
  )

  if (!changesAnything(changes)) {
    return changedDataAssetResponse(request, h, stored, {
      user,
      today,
      returnedToDraft: false
    })
  }

  const { effect, setKeywords } = await checkedChange(request, {
    stored,
    changes,
    relationships
  })
  const dataAsset = await saveChange(request, {
    stored,
    changes,
    effect,
    setKeywords
  })

  return changedDataAssetResponse(request, h, dataAsset, {
    user,
    today,
    returnedToDraft: effect.returnedToDraft
  })
}

const changeRoute = {
  method: 'PATCH',
  path: DATA_ASSET_ADDRESS,
  options: {
    auth: { access: { scope: MANAGER_ROLES } },
    plugins: rateLimitedAs(rateLimitKinds.changes),
    ext: { onPostAuth: { method: assertMayChangeDataAsset } },
    validate: { params: ADDRESS_PARAMETERS, payload: DATA_ASSET_CHANGE }
  },
  handler: changeDataAssetDetails
}

export const dataAssetUpdateRoutes = [changeRoute]
