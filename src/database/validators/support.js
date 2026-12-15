import { collectionNames } from '#/database/collection-names.js'
import { BEFORE_FIRST_IDENTIFIER } from '#/database/identifier-sequence.js'
import {
  changeTypeCodes,
  itemChangeKindCodes,
  madeByRoleCodes
} from '#/reference-data/internal-codes.js'
import {
  address,
  code,
  createdAttributeNames,
  createdAttributes,
  date,
  documentWith,
  id,
  listOf,
  name,
  oneOf
} from '#/database/validators/fields.js'

const attributeChange = documentWith({
  required: ['attributeName'],
  properties: {
    attributeName: name,
    previousValue: {},
    newValue: {}
  }
})

const itemChange = documentWith({
  required: ['memberName', 'changeKindCode'],
  properties: {
    memberName: name,
    changeKindCode: oneOf(itemChangeKindCodes),
    itemId: id,
    code,
    itemName: name,
    personId: id,
    governanceRoleCode: code,
    organisationId: id,
    effectiveFromDate: date,
    effectiveToDate: date,
    targetResourceIdentifier: address,
    relationshipTypeCode: code,
    attributeChanges: listOf(attributeChange)
  }
})

export const supportSchemas = Object.freeze({
  [collectionNames.dataAssetChanges]: documentWith({
    required: [
      '_id',
      'dataAssetId',
      'changeTypeCode',
      'madeByRoleCode',
      'attributeChanges',
      'itemChanges',
      ...createdAttributeNames
    ],
    properties: {
      _id: id,
      dataAssetId: id,
      changeTypeCode: oneOf(changeTypeCodes),
      madeByRoleCode: oneOf(madeByRoleCodes),
      attributeChanges: listOf(attributeChange),
      itemChanges: listOf(itemChange),
      ...createdAttributes
    }
  }),

  [collectionNames.identifierSequences]: documentWith({
    required: ['_id', 'name', 'lastIssuedNumber'],
    properties: {
      _id: id,
      name,
      lastIssuedNumber: { bsonType: 'int', minimum: BEFORE_FIRST_IDENTIFIER }
    }
  }),

  [collectionNames.databaseChanges]: documentWith({
    required: ['_id', 'name', 'appliedDateTime'],
    properties: {
      _id: id,
      name,
      appliedDateTime: date
    }
  })
})
