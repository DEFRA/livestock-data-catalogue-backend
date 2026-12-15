import { shownAttributes, systemMeta } from '#/json-api/resources.js'

const PEOPLE = 'people'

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

export function personNameResource(person, details) {
  return {
    type: PEOPLE,
    id: person.id,
    attributes: { name: details.name },
    meta: { directoryStatus: details.status }
  }
}
