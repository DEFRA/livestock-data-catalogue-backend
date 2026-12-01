import {
  collectionNames,
  referenceCollectionNames
} from '#/database/collection-names.js'
import {
  address,
  code,
  createdAttributeNames,
  createdAttributes,
  documentWith,
  id,
  name,
  text
} from '#/database/validators/fields.js'

// The 13 reference collections (data model, section 3.8). Values are added,
// never changed, in Phase 1 (BQ5), so they have no update attributes.

// The fields some reference collections have as well as the usual ones
const extraFields = {
  [collectionNames.categories]: { vocabularyReference: address },
  [collectionNames.jurisdictions]: { reference: address },
  [collectionNames.distributionFormats]: { mediaType: name },
  [collectionNames.licences]: { versionNumber: name, reference: address }
}

// Licences have a version and an address instead of a description (S23, Q17)
const withoutDescription = new Set([collectionNames.licences])

// The fields a person gives a reference value: its code, name and, except
// on licences, description, and its list's extra fields
function valueFields(collectionName) {
  const description = withoutDescription.has(collectionName)
    ? {}
    : { description: text }

  return {
    code,
    name,
    ...description,
    ...extraFields[collectionName]
  }
}

function referenceValueSchema(collectionName) {
  return documentWith({
    required: ['_id', 'code', 'name', ...createdAttributeNames],
    properties: {
      _id: id,
      ...valueFields(collectionName),
      ...createdAttributes
    }
  })
}

export const referenceValueSchemas = Object.freeze(
  Object.fromEntries(
    referenceCollectionNames.map((collectionName) => [
      collectionName,
      referenceValueSchema(collectionName)
    ])
  )
)

/**
 * The names of each reference collection's value fields, which are also
 * the API's attribute names: everything but the internal ID and the
 * system attributes.
 */
export const referenceValueFieldNames = Object.freeze(
  Object.fromEntries(
    referenceCollectionNames.map((collectionName) => [
      collectionName,
      Object.freeze(Object.keys(valueFields(collectionName)))
    ])
  )
)
