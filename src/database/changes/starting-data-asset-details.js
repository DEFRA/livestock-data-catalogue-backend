import { businessDateFromText } from '#/repositories/business-dates.js'
import {
  newGovernanceItemId,
  toStoredCustodian
} from '#/repositories/governance-updates.js'
import { idFromText, newId } from '#/repositories/ids.js'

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

function informationAssetLink(informationAssetIds, informationAssetName) {
  const id = idOrThrow(
    informationAssetIds,
    informationAssetName,
    'information asset'
  )

  return id === null ? {} : { informationAssetId: idFromText(id) }
}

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
