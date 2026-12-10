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

// The 3 collections the service writes itself (data model, sections 3.11
// and 3.12, and the one-off data changes, ADR 0008)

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

// One item added, removed, changed or withdrawn in a list, held by what
// identifies it in its list, as the prototype's history does (data model,
// section 3.11): a category's or jurisdiction's code; a keyword's ID and
// name; a distribution's ID and name, with its changed members; a
// custodian's ID, organisation and dates; an assignment's ID, person, role
// and dates; or a relationship's ID, target and type. A person is held only
// by their internal ID, never by name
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

  // The one-off data changes that have run (ADR 0008): each is recorded by
  // its name, once
  [collectionNames.databaseChanges]: documentWith({
    required: ['_id', 'name', 'appliedDateTime'],
    properties: {
      _id: id,
      name,
      appliedDateTime: date
    }
  })
})
