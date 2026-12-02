import { roles } from '#/common/constants/roles.js'
import { logRecordSaved } from '#/common/helpers/logging/record-saved.js'
import { collectionNames } from '#/database/collection-names.js'
import { changesAnything } from '#/domain/changes.js'
import {
  auditedMemberNames,
  changedDataAsset,
  changesSearchWords,
  changesToDataAsset,
  dateOrderProblems,
  historyChanges,
  publicationStateEffect,
  returnToDraftChanges
} from '#/domain/data-asset-changes.js'
import { historyEntry } from '#/domain/material-changes.js'
import { canManage, permissionsFor, roleActedIn } from '#/domain/permissions.js'
import { searchWordsOf } from '#/domain/search-words.js'
import { dataAssetResource } from '#/json-api/data-asset-resource.js'
import { revisionMismatchError } from '#/json-api/entity-tags.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'
import { rateLimitKinds, rateLimitedAs } from '#/plugins/rate-limit.js'
import {
  changeTypes,
  publicationStates
} from '#/reference-data/internal-codes.js'
import {
  changeDataAsset,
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

// One line, and one audit event, for each change saved, with only the
// data asset's identifier and, for a material change, the names of the
// members it changed (`logRecordSaved`)
const CHANGED = Object.freeze({
  record: 'dataAsset',
  action: 'data-asset-changed',
  message: 'Data asset changed'
})

const STILL_VISIBLE =
  'Catalogue users can still see this data asset, so it must keep everything it needs to be published'

function attributePointer(member) {
  return `/data/attributes/${member}`
}

function titleNameInUseError() {
  return refusedError('TITLE_NAME_IN_USE', {
    source: { pointer: TITLE_NAME_POINTER }
  })
}

// The rules, section 5, step 8: no other data asset has the new title,
// ignoring case. The unique index decides if another save takes it meanwhile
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

// The rules, section 5, step 9: 422 DATE_ORDER for each pair of dates the
// change leaves out of order, in S06's words, all at once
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

// The rules, section 4.2: one error for each publication check the change
// would make a deprecated data asset newly fail, naming the member that
// fixes it
function deprecatedMustStayCompleteError(refusals) {
  return jsonApiError(
    refusals.map(({ message, member }) =>
      errorObject('DEPRECATED_MUST_STAY_COMPLETE', {
        detail: `${STILL_VISIBLE}: ${message}`,
        meta: { member }
      })
    )
  )
}

async function namesOf(db, keywordIds) {
  const keywords =
    keywordIds.length > 0
      ? await findSupportingRecords(db, collectionNames.keywords, keywordIds)
      : []
  return keywords.map(({ id, name }) => [id, name])
}

// The keywords whose names the change needs and doesn't have yet: those
// it removes, for its change history, or, when only the title or
// description changes, those the data asset keeps, for its search words
function keywordIdsToName(stored, after, { changes, setKeywords }) {
  const afterIds = after.keywordIds ?? []

  if (setKeywords !== undefined || changes.unset.includes('keywordIds')) {
    return (stored.keywordIds ?? []).filter((id) => !afterIds.includes(id))
  }
  return changesSearchWords(changes) ? afterIds : []
}

// The names of the keywords the change needs, by ID: those it sets, read
// when their references were checked, and any others it needs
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

// The rules, section 5, step 13: the search words, when the title,
// description or keywords change, and the publication state, when the
// change sends the data asset back to Draft
function stampedFields(after, { changes, effect, keywordNames }) {
  return {
    ...changes.set,
    ...(changesSearchWords(changes) &&
      searchWordsOf({
        titleName: after.titleName,
        description: after.description,
        // Keywords are never removed, so each has a name
        keywordNames: (after.keywordIds ?? [])
          .filter((id) => keywordNames.has(id))
          .map((id) => keywordNames.get(id))
      })),
    ...(effect.returnedToDraft && {
      publicationStateCode: publicationStates.draft
    })
  }
}

// A material change's history entries: what it changed and, when it sent
// a published data asset back to Draft, that too (rules, section 4.1)
function historyEntries(recorded, { effect, madeBy, now }) {
  if (!effect.material) {
    return []
  }

  return [
    historyEntry({
      changeTypeCode: changeTypes.changed,
      madeBy,
      now,
      changes: recorded
    }),
    ...(effect.returnedToDraft
      ? [
          historyEntry({
            changeTypeCode: changeTypes.returnedToDraft,
            madeBy,
            now,
            changes: returnToDraftChanges()
          })
        ]
      : [])
  ]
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

// 200 with the data asset as this user sees it, its revision as its
// `ETag`, and whether the change sent it back to Draft (A5)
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

// The rules, section 5, steps 7 to 12: the references, the title, the
// dates, then what the change does to the publication state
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

// The rules, section 5, steps 13 and 14: the stamp, then the write, with
// the change's history entries, and the audit event and log line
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
      entries: historyEntries(recorded, {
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
    effect.material
      ? { memberNames: auditedMemberNames(recorded, effect.returnedToDraft) }
      : {}
  )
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

  // Saving the values it already has changes nothing (D40)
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
    auth: { access: { scope: [roles.dataSteward, roles.administrator] } },
    plugins: rateLimitedAs(rateLimitKinds.changes),
    // Who and what, the state and the revision, before the body is checked
    ext: { onPostAuth: { method: assertMayChangeDataAsset } },
    validate: { params: ADDRESS_PARAMETERS, payload: DATA_ASSET_CHANGE }
  },
  handler: changeDataAssetDetails
}

/**
 * Changing a data asset's details (API, sections 4.1 and 6.1; S05 to S16
 * and S25; rules, sections 4 and 5). Its managers send only the members to
 * change, with its `If-Match`. Each change runs the save rules in their
 * order (BD15), sets the Metadata Date to today, and is written with its
 * change history entries and audit event. A material change sends a
 * published data asset back to Draft (Q41), a deprecated one stays
 * deprecated unless the change would make it newly fail a publication
 * check (Q42), and a retired one can't change. Saving the values it
 * already has changes nothing (D40). Every response says whether the data
 * asset went back to Draft (`meta.returnedToDraft`, A5).
 */
export const dataAssetUpdateRoutes = [changeRoute]
