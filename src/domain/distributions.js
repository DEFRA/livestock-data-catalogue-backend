import { MAX_DATA_ASSET_LIST_ITEMS } from '#/common/constants/limits.js'
import { changesToRecord } from '#/domain/changes.js'
import { stateEffectOf } from '#/domain/data-asset-changes.js'
import { attributeChange, isMaterialMember } from '#/domain/material-changes.js'
import { publicationStates } from '#/reference-data/internal-codes.js'

// The rules for a data asset's distributions (S18 to S24, Q27; rules,
// sections 4, 5 and 5.1; data model, section 3.1.1). Pure functions,
// tested without a database. Values are in their stored form: codes and
// internal IDs as text, and each distribution's `_id` as its `id`.

/** The data asset's member that holds its distributions, and their type. */
export const DISTRIBUTIONS = 'distributions'

// The distribution type whose distributions have a broker and topic (S18)
const EVENT_STREAM = 'EVENT_STREAM'
const TYPE_FIELD = 'distributionTypeCode'
const EVENT_STREAM_FIELDS = Object.freeze(['brokerReference', 'topicName'])
const NAME = 'name'

function member(name, field = name) {
  return Object.freeze({ name, field })
}

/**
 * Each member of a distribution (API, section 6.2): its API name, and the
 * field it's saved in. The attributes come first, then the links to
 * reference values and the data service.
 */
export const DISTRIBUTION_MEMBERS = Object.freeze([
  member(NAME),
  member('description'),
  member('accessReference'),
  member('downloadReference'),
  member('brokerReference'),
  member('topicName'),
  member('byteSizeQuantity'),
  member('versionNumber'),
  member('distributionType', TYPE_FIELD),
  member('accessMethod', 'accessMethodCode'),
  member('distributionFormat', 'distributionFormatCode'),
  member('authenticationMethod', 'authenticationMethodCode'),
  member('licence', 'licenceCode'),
  member('dataService', 'dataServiceId')
])

const NAME_BY_FIELD = new Map(
  DISTRIBUTION_MEMBERS.map(({ name, field }) => [field, name])
)

// Every member but the name, which is needed to save, can be removed
const REMOVABLE_FIELDS = new Set(
  DISTRIBUTION_MEMBERS.map(({ field }) => field).filter(
    (field) => field !== NAME
  )
)

// Names are unique within a data asset ignoring case, as the database's
// case-insensitive collation compares them: accents still count (S18)
const NAMES = new Intl.Collator('en', { sensitivity: 'accent' })

/** What can stop a distribution being added, besides its references. */
export const distributionProblems = Object.freeze({
  nameInUse: 'DISTRIBUTION_NAME_IN_USE',
  listFull: 'LIST_FULL'
})

function distributionsOf(dataAsset) {
  return dataAsset.distributions ?? []
}

/**
 * Whether a distribution can be added to the data asset: not when it's
 * deprecated, because a distribution can be saved with only its name, so
 * adding one could leave the data asset incomplete while catalogue users
 * can still see it, as the prototype refuses (follow-up (d), BQ14).
 * @param {{ publicationStateCode: string }} dataAsset
 * @returns {boolean}
 */
export function mayAddDistribution(dataAsset) {
  return dataAsset.publicationStateCode !== publicationStates.deprecated
}

/**
 * Whether another of the data asset's distributions has this name,
 * ignoring case (S18). Other data assets can use the same name.
 * @param {{ distributions?: { id: string, name: string }[] }} dataAsset
 * @param {string} name
 * @param {{ exceptId?: string }} [options] the distribution being renamed
 * @returns {boolean}
 */
export function isDistributionNameInUse(dataAsset, name, { exceptId } = {}) {
  return distributionsOf(dataAsset).some(
    (distribution) =>
      distribution.id !== exceptId &&
      NAMES.compare(distribution.name, name) === 0
  )
}

/**
 * What stops a new distribution being added to the data asset, if
 * anything, in the order of the rules, section 5: its name in use (step
 * 8), then a full list (step 10, A8).
 * @param {{ distributions?: { id: string, name: string }[] }} dataAsset
 * @param {{ name: string }} distribution
 * @returns {string | null} one of `distributionProblems`, or `null`
 */
export function addDistributionProblem(dataAsset, { name }) {
  if (isDistributionNameInUse(dataAsset, name)) {
    return distributionProblems.nameInUse
  }

  return distributionsOf(dataAsset).length >=
    MAX_DATA_ASSET_LIST_ITEMS.distributions
    ? distributionProblems.listFull
    : null
}

function stopsBeingEventStream(stored, { set, unset }) {
  return (
    stored[TYPE_FIELD] === EVENT_STREAM &&
    (Object.hasOwn(set, TYPE_FIELD) || unset.includes(TYPE_FIELD))
  )
}

// The broker reference and topic name go, even when the same change sends
// them: they only belong to an event stream
function withoutEventStreamDetails(stored, { set, unset }) {
  const kept = Object.fromEntries(
    Object.entries(set).filter(
      ([field]) => !EVENT_STREAM_FIELDS.includes(field)
    )
  )
  const cleared = EVENT_STREAM_FIELDS.filter(
    (field) => stored[field] !== undefined && !unset.includes(field)
  )

  return { set: kept, unset: [...unset, ...cleared] }
}

/**
 * What a change does to a distribution: the fields it gives a new value,
 * and the optional ones it removes. `null` removes a value; the name can't
 * be removed. A member sent with the value it already has changes nothing
 * (D40). When an event stream's type changes to another, or is removed,
 * its broker reference and topic name are cleared too, as the prototype
 * does (rules, section 5, step 6; A2, REG-BR-019).
 * @param {Record<string, unknown>} stored the distribution as saved
 * @param {Record<string, unknown>} requested each field the request sends,
 *   by the name it's saved in: its new value, or `null` to remove it
 * @returns {{ set: Record<string, unknown>, unset: string[] }}
 */
export function changesToDistribution(stored, requested) {
  const changes = changesToRecord(stored, requested, REMOVABLE_FIELDS)

  return stopsBeingEventStream(stored, changes)
    ? withoutEventStreamDetails(stored, changes)
    : changes
}

/**
 * The distribution as it would be after a change.
 * @param {Record<string, unknown>} stored
 * @param {{ set: Record<string, unknown>, unset: string[] }} changes
 * @returns {Record<string, unknown>}
 */
export function changedDistribution(stored, { set, unset }) {
  const after = { ...stored, ...set }
  for (const field of unset) {
    delete after[field]
  }
  return after
}

/**
 * The data asset with these distributions instead of its own, to check
 * what a change would do to it.
 * @param {Record<string, unknown>} dataAsset
 * @param {object[]} distributions
 * @returns {Record<string, unknown>}
 */
export function withDistributions(dataAsset, distributions) {
  return { ...dataAsset, distributions }
}

/**
 * What adding, changing or removing a distribution does to the data
 * asset's publication state (rules, sections 4.1 and 4.2): it's always
 * material (Q28), so a published data asset goes back to Draft; and a
 * deprecated one is refused any change that would make it newly fail a
 * publication check, such as losing its only distribution (Q27, Q42).
 * @param {Record<string, unknown>} stored the data asset as saved
 * @param {Record<string, unknown>} after the data asset after the change
 * @param {{ today: Date }} options
 * @returns {{ refusals: { code: string, message: string, member: string }[] } | { material: boolean, returnedToDraft: boolean }}
 */
export function distributionChangeEffect(stored, after, { today }) {
  return stateEffectOf(stored, after, {
    material: isMaterialMember(DISTRIBUTIONS),
    today
  })
}

function memberChanges(stored, changes) {
  const after = changedDistribution(stored, changes)

  return [...Object.keys(changes.set), ...changes.unset].map((field) =>
    attributeChange(NAME_BY_FIELD.get(field), stored[field], after[field])
  )
}

/**
 * What a change history entry records of a distribution added, changed or
 * removed (data model, section 3.11): its ID and name, as the prototype's
 * history does, and for a change, each member it changed by its API name,
 * with its full old and new values.
 * @param {string} changeKindCode one of `itemChangeKinds`
 * @param {{ id: string, name: string }} distribution as it was before the
 *   change, or as it's added
 * @param {{ changes?: { set: Record<string, unknown>, unset: string[] } }} [options]
 *   for a change, what it does, from `changesToDistribution`
 * @returns {{ attributeChanges: object[], itemChanges: object[] }}
 */
export function distributionHistoryChanges(
  changeKindCode,
  distribution,
  { changes } = {}
) {
  const after = changes
    ? changedDistribution(distribution, changes)
    : distribution

  return {
    attributeChanges: [],
    itemChanges: [
      {
        memberName: DISTRIBUTIONS,
        changeKindCode,
        itemId: distribution.id,
        itemName: after.name,
        ...(changes && {
          attributeChanges: memberChanges(distribution, changes)
        })
      }
    ]
  }
}
