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

// What a change to a data asset's details does (rules, sections 4 and 5;
// BD15). Pure functions of the stored data asset, the values the request
// sends and today's date, so every route applies the same rules, in the
// rules' order, and they're tested without a database.
//
// Values are in their stored form, as the repository gives them: internal
// IDs and codes as text, business dates as Dates, lists as arrays.

const LIST = 'list'
const TITLE_NAME = 'titleName'
const DESCRIPTION = 'description'

function member(name, field = name, kind = 'value') {
  return Object.freeze({ name, field, kind })
}

/**
 * Each member a change to a data asset's details can set (API, section
 * 4.2): its API name, the field it's saved in, and whether it's a list.
 * The owning organisation, the publication state, the service's dates and
 * the embedded lists change only in their own ways (rules, section 5.3).
 */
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

// Needed to save, so a change can replace them but never remove them
const REQUIRED_FIELDS = Object.freeze([TITLE_NAME, DESCRIPTION])

// What the search words are made of (rules, section 10)
const SEARCHED_FIELDS = Object.freeze([TITLE_NAME, DESCRIPTION, 'keywordIds'])

// Lists whose items the change history holds by their code, rather than
// by their ID and name, as keywords are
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

// Business dates compare by their day, lists as sets, anything else as is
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

/**
 * What a change does to a data asset: the fields it gives a new value, and
 * the optional ones it removes. `null`, or an empty list, removes a value.
 * A member sent with the value it already has, or a list with the same
 * items in any order, changes nothing (prototype decision D40).
 * @param {Record<string, unknown>} stored the data asset as saved
 * @param {Record<string, unknown>} requested each field the request sends,
 *   by the name it's saved in: its new value, or `null` to remove it
 * @returns {{ set: Record<string, unknown>, unset: string[] }}
 */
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

    // Repeated codes or keywords are saved once (rules, section 5, step 6)
    const newValue = Array.isArray(value) ? [...new Set(value)] : value
    if (!isSame(stored[field], newValue)) {
      set[field] = newValue
    }
  }

  return { set, unset }
}

/**
 * The data asset as it would be after a change.
 * @param {Record<string, unknown>} stored
 * @param {{ set: Record<string, unknown>, unset: string[] }} changes
 * @returns {Record<string, unknown>}
 */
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

/**
 * Whether a change changes a member the search words are made of: the
 * title, the description or the keywords.
 * @param {{ set: Record<string, unknown>, unset: string[] }} changes
 * @returns {boolean}
 */
export function changesSearchWords(changes) {
  return changedFields(changes).some((field) => SEARCHED_FIELDS.includes(field))
}

/**
 * The pairs of dates a change leaves out of order (rules, section 5,
 * step 9), using its new values together with the stored ones. Only pairs
 * with a date the change sets are reported, each by the member the request
 * sent: the later date when it sent both. Removing a date never puts a
 * pair out of order.
 * @param {Record<string, unknown>} stored
 * @param {{ set: Record<string, unknown>, unset: string[] }} changes
 * @returns {{ member: string, message: string }[]}
 */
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

/**
 * What a change's history entry records (rules, section 4; A9): each
 * material member it changed, with its full old and new values, and each
 * category, keyword or jurisdiction it added or removed, held by its code,
 * or by a keyword's ID and name. Members that aren't material, such as the
 * review details or the delivery group, aren't recorded.
 * @param {Record<string, unknown>} stored
 * @param {{ set: Record<string, unknown>, unset: string[] }} changes
 * @param {{ keywordNames: ReadonlyMap<string, string> }} names the names of
 *   the keywords added or removed, by ID
 * @returns {{ attributeChanges: object[], itemChanges: object[] }}
 */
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

/**
 * Whether a change is material (rules, section 4).
 * @param {{ set: Record<string, unknown>, unset: string[] }} changes
 * @returns {boolean}
 */
export function isMaterialDataAssetChange(changes) {
  return changedFields(changes).some((field) =>
    isMaterialMember(memberOf(field).name)
  )
}

/**
 * What a change does to the data asset's publication state (rules,
 * sections 4.1 and 4.2): a material change to a published data asset sends
 * it back to Draft; a change to a deprecated data asset that would make it
 * newly fail a publication check is refused, with every check it would
 * newly fail; anything else keeps its state. A retired data asset never
 * gets this far.
 * @param {Record<string, unknown>} stored
 * @param {{ set: Record<string, unknown>, unset: string[] }} changes
 * @param {{ today: Date }} options
 * @returns {{ refusals: { code: string, message: string, member: string }[] } | { material: boolean, returnedToDraft: boolean }}
 */
export function publicationStateEffect(stored, changes, { today }) {
  return stateEffectOf(stored, changedDataAsset(stored, changes), {
    material: isMaterialDataAssetChange(changes),
    today
  })
}

/**
 * What any change does to the data asset's publication state, from the
 * data asset before and after it (rules, sections 4.1 and 4.2), as
 * `publicationStateEffect` says: for a change to an item it holds, such as
 * a distribution, whose own rules say whether it's material.
 * @param {Record<string, unknown>} stored
 * @param {Record<string, unknown>} after the data asset after the change
 * @param {{ material: boolean, today: Date }} options
 * @returns {{ refusals: { code: string, message: string, member: string }[] } | { material: boolean, returnedToDraft: boolean }}
 */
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

/**
 * What a return to Draft records in the change history: the publication
 * state, from PUBLISHED to DRAFT (rules, section 4.1).
 * @returns {{ attributeChanges: object[], itemChanges: object[] }}
 */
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

// The return to Draft follows from the change, so its entry is a
// millisecond later, and "newest first" always lists it before the change
const RETURN_TO_DRAFT_DELAY_MILLISECONDS = 1

/**
 * A change's history entries (BD6; rules, section 4.1): none for a change
 * that isn't material; otherwise a CHANGED entry with what it recorded
 * and, when it sent a published data asset back to Draft, a
 * RETURNED_TO_DRAFT entry, a millisecond later.
 * @param {{ attributeChanges: object[], itemChanges: object[] }} recorded
 * @param {object} change
 * @param {{ material: boolean, returnedToDraft: boolean }} change.effect
 * @param {{ userId: string, roleCode: string }} change.madeBy
 * @param {Date} change.now
 * @returns {object[]}
 */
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

/**
 * What a change's audit event records of it (API, section 9): for a
 * material change, the names of the members it changed, each once, with
 * the publication state when it went back to Draft; nothing for a change
 * that isn't material.
 * @param {{ attributeChanges: object[], itemChanges: object[] }} recorded
 *   from `historyChanges`
 * @param {{ material: boolean, returnedToDraft: boolean }} effect
 * @returns {{ memberNames?: string[] }}
 */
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
