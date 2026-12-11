import { businessDateFromText } from '#/repositories/business-dates.js'
import {
  newGovernanceItemId,
  toStoredCustodian
} from '#/repositories/governance-updates.js'
import { idFromText, newId } from '#/repositories/ids.js'

// What the starting data asset's links, dates, custodians and
// distributions become in stored form, for the one-off change
// `2026-12-add-starting-records`. Every link is by name, found in the IDs
// of the records the change added or found.

/**
 * The internal ID, as text, kept for a name. A name that was never added or
 * found is a mistake in the starting records, and fails with a clear error.
 * An information asset the change found but didn't link to is kept as
 * `null`.
 * @param {Map<string, string | null>} ids
 * @param {string} name
 * @param {string} kind what the record is called, for the error
 * @returns {string | null}
 */
export function idOrThrow(ids, name, kind) {
  const id = ids.get(name)
  if (id === undefined) {
    throw new Error(`A starting record links to a missing ${kind}: ${name}`)
  }
  return id
}

function distributionOf(distribution, dataServiceIds) {
  const { dataServiceName, ...fields } = distribution

  return {
    _id: newId(),
    ...fields,
    dataServiceId: idFromText(
      idOrThrow(dataServiceIds, dataServiceName, 'data service')
    )
  }
}

// A custodian as the API stores one (`toStoredCustodian`): its own `_id`,
// the organisation's internal ID and the effective from date as the API
// stores a business date. It has no end date and isn't withdrawn (SQ2)
function custodianOf({ organisationName, effectiveFromDate }, organisationIds) {
  return toStoredCustodian({
    id: newGovernanceItemId(),
    organisationId: idOrThrow(
      organisationIds,
      organisationName,
      'organisation'
    ),
    effectiveFromDate: businessDateFromText(effectiveFromDate)
  })
}

// The information asset's link, or nothing if the change found one with the
// starting record's name but a different classification or retention
// period, which it doesn't link to
function informationAssetLink(informationAssetIds, informationAssetName) {
  const id = idOrThrow(
    informationAssetIds,
    informationAssetName,
    'information asset'
  )

  return id === null ? {} : { informationAssetId: idFromText(id) }
}

/**
 * The fields of a starting data asset besides what every new data asset
 * starts with, in stored form, for `addDataAsset`'s `details`.
 * @param {object} spec the starting data asset, without its title,
 *   description and owning organisation
 * @param {{ organisationIds: Map, deliveryGroupIds: Map, dataServiceIds: Map, informationAssetIds: Map, keywordIds: Map }} links
 *   the internal IDs, as text, by name
 * @returns {object}
 */
export function dataAssetDetailsOf(spec, links) {
  const {
    deliveryGroupName,
    informationAssetName,
    validFromDate,
    custodians,
    keywordNames,
    distributions,
    ...details
  } = spec

  return {
    ...details,
    deliveryGroupId: idFromText(
      idOrThrow(links.deliveryGroupIds, deliveryGroupName, 'delivery group')
    ),
    ...informationAssetLink(links.informationAssetIds, informationAssetName),
    validFromDate: businessDateFromText(validFromDate),
    custodians: custodians.map((custodian) =>
      custodianOf(custodian, links.organisationIds)
    ),
    keywordIds: keywordNames.map((name) =>
      idFromText(idOrThrow(links.keywordIds, name, 'keyword'))
    ),
    distributions: distributions.map((distribution) =>
      distributionOf(distribution, links.dataServiceIds)
    )
  }
}
