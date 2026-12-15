import {
  attributeChange,
  changedMemberNames,
  historyEntry,
  isMaterialMember
} from '#/domain/material-changes.js'
import {
  dateOrderMessage,
  datesOutOfOrder,
  newPublicationProblems
} from '#/domain/publication-checks.js'
import {
  changeTypes,
  itemChangeKinds,
  publicationStates
} from '#/reference-data/internal-codes.js'

const LIST = 'list'
const TITLE_NAME = 'titleName'
const DESCRIPTION = 'description'

function member(name, field = name, kind = 'value') {
  return Object.freeze({ name, field, kind })
}

export const CHANGEABLE_MEMBERS = Object.freeze([
  member(TITLE_NAME),
  member(DESCRIPTION),
  member('accessRightsDescription'),
  member('provenanceDescription'),
  member('spatialCoverageDescription'),
  member('versionNumber'),
  member('creationDate'),
  member('modificationDate'),
  member('validFromDate'),
  member('validToDate'),
  member('coverageStartDate'),
  member('coverageEndDate'),
  member('lastReviewedDate'),
  member('nextReviewDate'),
  member('reviewFrequencyMonthQuantity'),
  member('dataAssetType', 'dataAssetTypeCode'),
  member('domain', 'domainCode'),
  member('lifecycleState', 'lifecycleStateCode'),
  member('updateFrequency', 'updateFrequencyCode'),
  member('creator', 'creatorPersonId'),
  member('lastReviewedBy', 'lastReviewedByPersonId'),
  member('approvedBy', 'approvedByPersonId'),
  member('deliveryGroup', 'deliveryGroupId'),
  member('informationAsset', 'informationAssetId'),
  member('categories', 'categoryCodes', LIST),
  member('keywords', 'keywordIds', LIST),
  member('jurisdictions', 'jurisdictionCodes', LIST)
])

const MEMBER_BY_FIELD = new Map(
  CHANGEABLE_MEMBERS.map((changeable) => [changeable.field, changeable])
)

const REQUIRED_FIELDS = Object.freeze([TITLE_NAME, DESCRIPTION])

const SEARCHED_FIELDS = Object.freeze([TITLE_NAME, DESCRIPTION, 'keywordIds'])

const CODE_LISTS = Object.freeze(['categoryCodes', 'jurisdictionCodes'])

function memberOf(field) {
  const changeable = MEMBER_BY_FIELD.get(field)

  if (!changeable) {
    throw new TypeError(`${field} isn't a member a change can set`)
  }
  return changeable
}

function isEmpty(value) {
  return (
    value === undefined ||
    value === null ||
    (Array.isArray(value) && value.length === 0)
  )
}

function sameList(stored, requested) {
  const storedItems = new Set(stored)
  return (
    storedItems.size === requested.length &&
    requested.every((item) => storedItems.has(item))
  )
}

function isSame(stored, requested) {
  if (stored instanceof Date && requested instanceof Date) {
    return stored.getTime() === requested.getTime()
  }
  if (Array.isArray(stored) && Array.isArray(requested)) {
    return sameList(stored, requested)
  }
  return stored === requested
}

function assertRemovable(field, value) {
  if (isEmpty(value) && REQUIRED_FIELDS.includes(field)) {
    throw new TypeError(`${field} is needed to save, so can't be removed`)
  }
}

export function changesToDataAsset(stored, requested) {
  const set = {}
  const unset = []

  for (const [field, value] of Object.entries(requested)) {
    memberOf(field)
    assertRemovable(field, value)

    if (isEmpty(value)) {
      if (!isEmpty(stored[field])) {
        unset.push(field)
      }
      continue
    }

    const newValue = Array.isArray(value) ? [...new Set(value)] : value
    if (!isSame(stored[field], newValue)) {
      set[field] = newValue
    }
  }

  return { set, unset }
}

export function changedDataAsset(stored, { set, unset }) {
  const after = { ...stored, ...set }
  for (const field of unset) {
    delete after[field]
  }
  return after
}

function changedFields({ set, unset }) {
  return [...Object.keys(set), ...unset]
}

export function changesSearchWords(changes) {
  return changedFields(changes).some((field) => SEARCHED_FIELDS.includes(field))
}

export function dateOrderProblems(stored, changes) {
  const sent = (field) => Object.hasOwn(changes.set, field)

  return datesOutOfOrder(changedDataAsset(stored, changes))
    .filter(({ later, earlier }) => sent(later) || sent(earlier))
    .map((pair) => ({
      member: sent(pair.later) ? pair.later : pair.earlier,
      message: dateOrderMessage(pair)
    }))
}

function listItemChanges(fieldName, before, after, describe) {
  const { name } = memberOf(fieldName)
  const beforeItems = new Set(before ?? [])
  const afterItems = new Set(after ?? [])
  const changesOf = (items, others, changeKindCode) =>
    [...items]
      .filter((item) => !others.has(item))
      .map((item) => ({ memberName: name, changeKindCode, ...describe(item) }))

  return [
    ...changesOf(beforeItems, afterItems, itemChangeKinds.removed),
    ...changesOf(afterItems, beforeItems, itemChangeKinds.added)
  ]
}

function describeListItem(field, keywordNames) {
  if (CODE_LISTS.includes(field)) {
    return (code) => ({ code })
  }
  return (id) => ({
    itemId: id,
    ...(keywordNames.has(id) && { itemName: keywordNames.get(id) })
  })
}

export function historyChanges(stored, changes, { keywordNames }) {
  const after = changedDataAsset(stored, changes)
  const material = changedFields(changes)
    .map(memberOf)
    .filter(({ name }) => isMaterialMember(name))

  return {
    attributeChanges: material
      .filter(({ kind }) => kind !== LIST)
      .map(({ name, field }) =>
        attributeChange(name, stored[field], after[field])
      ),
    itemChanges: material
      .filter(({ kind }) => kind === LIST)
      .flatMap(({ field }) =>
        listItemChanges(
          field,
          stored[field],
          after[field],
          describeListItem(field, keywordNames)
        )
      )
  }
}

export function isMaterialDataAssetChange(changes) {
  return changedFields(changes).some((field) =>
    isMaterialMember(memberOf(field).name)
  )
}

export function publicationStateEffect(stored, changes, { today }) {
  return stateEffectOf(stored, changedDataAsset(stored, changes), {
    material: isMaterialDataAssetChange(changes),
    today
  })
}

export function stateEffectOf(stored, after, { material, today }) {
  const state = stored.publicationStateCode

  if (state === publicationStates.deprecated) {
    const refusals = newPublicationProblems(stored, after, { today })
    if (refusals.length > 0) {
      return { refusals }
    }
  }

  return {
    material,
    returnedToDraft: material && state === publicationStates.published
  }
}

export function returnToDraftChanges() {
  return {
    attributeChanges: [
      attributeChange(
        'publicationState',
        publicationStates.published,
        publicationStates.draft
      )
    ],
    itemChanges: []
  }
}

const RETURN_TO_DRAFT_DELAY_MILLISECONDS = 1

export function changeHistoryEntries(recorded, { effect, madeBy, now }) {
  if (!effect.material) {
    return []
  }

  const changed = historyEntry({
    changeTypeCode: changeTypes.changed,
    madeBy,
    now,
    changes: recorded
  })
  if (!effect.returnedToDraft) {
    return [changed]
  }

  return [
    changed,
    historyEntry({
      changeTypeCode: changeTypes.returnedToDraft,
      madeBy,
      now: new Date(now.getTime() + RETURN_TO_DRAFT_DELAY_MILLISECONDS),
      changes: returnToDraftChanges()
    })
  ]
}

export function auditedChange(recorded, { material, returnedToDraft }) {
  if (!material) {
    return {}
  }

  return {
    memberNames: [
      ...changedMemberNames(recorded),
      ...(returnedToDraft ? ['publicationState'] : [])
    ]
  }
}
