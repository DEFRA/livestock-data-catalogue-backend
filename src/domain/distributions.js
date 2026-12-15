import { MAX_DATA_ASSET_LIST_ITEMS } from '#/common/constants/limits.js'
import { changesToRecord } from '#/domain/changes.js'
import { stateEffectOf } from '#/domain/data-asset-changes.js'
import { attributeChange, isMaterialMember } from '#/domain/material-changes.js'
import { publicationStates } from '#/reference-data/internal-codes.js'

export const DISTRIBUTIONS = 'distributions'

const EVENT_STREAM = 'EVENT_STREAM'
const TYPE_FIELD = 'distributionTypeCode'
const EVENT_STREAM_FIELDS = Object.freeze(['brokerReference', 'topicName'])
const NAME = 'name'

function member(name, field = name) {
  return Object.freeze({ name, field })
}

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

const REMOVABLE_FIELDS = new Set(
  DISTRIBUTION_MEMBERS.map(({ field }) => field).filter(
    (field) => field !== NAME
  )
)

const NAMES = new Intl.Collator('en', { sensitivity: 'accent' })

export const distributionProblems = Object.freeze({
  nameInUse: 'DISTRIBUTION_NAME_IN_USE',
  listFull: 'LIST_FULL'
})

function distributionsOf(dataAsset) {
  return dataAsset.distributions ?? []
}

export function mayAddDistribution(dataAsset) {
  return dataAsset.publicationStateCode !== publicationStates.deprecated
}

export function isDistributionNameInUse(dataAsset, name, { exceptId } = {}) {
  return distributionsOf(dataAsset).some(
    (distribution) =>
      distribution.id !== exceptId &&
      NAMES.compare(distribution.name, name) === 0
  )
}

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

export function changesToDistribution(stored, requested) {
  const changes = changesToRecord(stored, requested, REMOVABLE_FIELDS)

  return stopsBeingEventStream(stored, changes)
    ? withoutEventStreamDetails(stored, changes)
    : changes
}

export function changedDistribution(stored, { set, unset }) {
  const after = { ...stored, ...set }
  for (const field of unset) {
    delete after[field]
  }
  return after
}

export function withDistributions(dataAsset, distributions) {
  return { ...dataAsset, distributions }
}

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
