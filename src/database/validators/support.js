import { collectionNames } from '#/database/collection-names.js'
import {
  changeTypeCodes,
  itemChangeKindCodes,
  madeByRoleCodes
} from '#/reference-data/internal-codes.js'
import {
  createdAttributeNames,
  createdAttributes,
  documentWith,
  id,
  listOf,
  name,
  oneOf
} from '#/database/validators/fields.js'

// The 2 collections the service writes itself (data model, sections 3.11
// and 3.12)

// Before the first identifier is issued, so the first is position 0, DA11111
const BEFORE_FIRST_IDENTIFIER = -1

// One member's change: its old and new values can be of any type (a code,
// an ID, a date or text), so their types aren't checked
const attributeChange = documentWith({
  required: ['attributeName'],
  properties: {
    attributeName: name,
    previousValue: {},
    newValue: {}
  }
})

// One item added, removed, changed or withdrawn in a list. The fields that
// identify the item depend on the list (a code, a keyword's ID and name, a
// distribution's ID and name, and so on), and the data model doesn't name
// them yet, so this is the one embedded document that accepts other fields.
// The change history pull request (B8) names them and closes it.
const itemChange = {
  bsonType: 'object',
  required: ['memberName', 'changeKindCode'],
  properties: {
    memberName: name,
    changeKindCode: oneOf(itemChangeKindCodes)
  }
}

export const supportSchemas = Object.freeze({
  [collectionNames.dataAssetChanges]: documentWith({
    required: [
      '_id',
      'dataAssetId',
      'changeTypeCode',
      'madeByRoleCode',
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
  })
})
