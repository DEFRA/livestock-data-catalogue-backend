import { LOWER_CASE_UUID_PATTERN } from '#/common/constants/patterns.js'
import { collectionNames } from '#/database/collection-names.js'
import { securityClassifications } from '#/reference-data/code-lists.js'
import { codesOf } from '#/reference-data/frozen-list.js'
import { keywordLanguageCodes } from '#/reference-data/internal-codes.js'
import {
  address,
  code,
  createdAndUpdatedAttributeNames,
  createdAttributeNames,
  createdAttributes,
  documentWith,
  id,
  matching,
  name,
  oneOf,
  text,
  updatedAttributes
} from '#/database/validators/fields.js'

const systemAttributes = { ...createdAttributes, ...updatedAttributes }

export const coreRecordSchemas = Object.freeze({
  [collectionNames.organisations]: documentWith({
    required: [
      '_id',
      'name',
      'organisationTypeCode',
      ...createdAndUpdatedAttributeNames
    ],
    properties: {
      _id: id,
      name,
      abbreviatedName: name,
      description: text,
      websiteReference: address,
      parentOrganisationId: id,
      organisationTypeCode: code,
      ...systemAttributes
    }
  }),

  [collectionNames.people]: documentWith({
    required: [
      '_id',
      'entraObjectId',
      'organisationId',
      ...createdAndUpdatedAttributeNames
    ],
    properties: {
      _id: id,
      entraObjectId: matching(LOWER_CASE_UUID_PATTERN),
      organisationId: id,
      ...systemAttributes
    }
  }),

  [collectionNames.deliveryGroups]: documentWith({
    required: [
      '_id',
      'name',
      'organisationId',
      ...createdAndUpdatedAttributeNames
    ],
    properties: {
      _id: id,
      name,
      organisationId: id,
      description: text,
      ...systemAttributes
    }
  }),

  [collectionNames.dataServices]: documentWith({
    required: ['_id', 'titleName', ...createdAndUpdatedAttributeNames],
    properties: {
      _id: id,
      titleName: name,
      description: text,
      endpointReference: address,
      ...systemAttributes
    }
  }),

  [collectionNames.informationAssets]: documentWith({
    required: [
      '_id',
      'name',
      'securityClassificationCode',
      'retentionPeriodDescription',
      ...createdAndUpdatedAttributeNames
    ],
    properties: {
      _id: id,
      name,
      securityClassificationCode: oneOf(codesOf(securityClassifications)),
      retentionPeriodDescription: text,
      ...systemAttributes
    }
  }),

  [collectionNames.keywords]: documentWith({
    required: ['_id', 'name', 'languageCode', ...createdAttributeNames],
    properties: {
      _id: id,
      name,
      languageCode: oneOf(keywordLanguageCodes),
      ...createdAttributes
    }
  })
})
