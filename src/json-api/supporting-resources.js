import { shownAttributes, systemMeta } from '#/json-api/resources.js'

// The records a data asset can include that have no route of their own
// yet: keywords, information assets and data services (B10, B11), and the
// minimised views of people for someone who doesn't manage the data asset
// (A4). None has a GET address of its own, so none has `links.self` (A7).

const PEOPLE = 'people'

/**
 * A keyword as a JSON:API resource.
 * @param {{ id: string, name: string, languageCode: string, systemCreatedDateTime: Date }} keyword
 * @returns {object}
 */
export function keywordResource({
  id,
  name,
  languageCode,
  systemCreatedDateTime
}) {
  return {
    type: 'keywords',
    id,
    attributes: { name, languageCode },
    meta: { systemCreatedDateTime: systemCreatedDateTime.toISOString() }
  }
}

/**
 * An information asset as a JSON:API resource, with its security
 * classification.
 * @param {{ id: string, securityClassificationCode: string } & Record<string, unknown>} informationAsset
 * @returns {object}
 */
export function informationAssetResource(informationAsset) {
  return {
    type: 'informationAssets',
    id: informationAsset.id,
    attributes: shownAttributes(informationAsset, [
      'name',
      'retentionPeriodDescription'
    ]),
    relationships: {
      securityClassification: {
        data: {
          type: 'securityClassifications',
          id: informationAsset.securityClassificationCode
        }
      }
    },
    meta: systemMeta(informationAsset)
  }
}

/**
 * A data service as a JSON:API resource.
 * @param {{ id: string } & Record<string, unknown>} dataService
 * @returns {object}
 */
export function dataServiceResource(dataService) {
  return {
    type: 'dataServices',
    id: dataService.id,
    attributes: shownAttributes(dataService, [
      'titleName',
      'description',
      'endpointReference'
    ]),
    meta: systemMeta(dataService)
  }
}

/**
 * A data asset's current Data Owner or Data Steward, as someone who
 * doesn't manage the data asset sees them (A4): their name, email address
 * and organisation, from Microsoft Entra ID, or `null` with the reason in
 * `meta.directoryStatus`.
 * @param {{ id: string, organisationId: string }} person
 * @param {{ status: string, name: string | null, emailAddress: string | null }} details
 * @returns {object}
 */
export function personContactResource(person, details) {
  return {
    type: PEOPLE,
    id: person.id,
    attributes: {
      name: details.name,
      emailAddressReference: details.emailAddress
    },
    relationships: {
      organisation: {
        data: { type: 'organisations', id: person.organisationId }
      }
    },
    meta: { directoryStatus: details.status }
  }
}

/**
 * A data asset's creator or last reviewer, as someone who doesn't manage
 * the data asset sees them (A4): their name only.
 * @param {{ id: string }} person
 * @param {{ status: string, name: string | null }} details
 * @returns {object}
 */
export function personNameResource(person, details) {
  return {
    type: PEOPLE,
    id: person.id,
    attributes: { name: details.name },
    meta: { directoryStatus: details.status }
  }
}
