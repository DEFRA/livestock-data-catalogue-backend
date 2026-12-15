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

const extraFields = {
  [collectionNames.categories]: { vocabularyReference: address },
  [collectionNames.jurisdictions]: { reference: address },
  [collectionNames.distributionFormats]: { mediaType: name },
  [collectionNames.licences]: { versionNumber: name, reference: address }
}

const withoutDescription = new Set([collectionNames.licences])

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

export const referenceValueFieldNames = Object.freeze(
  Object.fromEntries(
    referenceCollectionNames.map((collectionName) => [
      collectionName,
      Object.freeze(Object.keys(valueFields(collectionName)))
    ])
  )
)
