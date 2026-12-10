import {
  collectionNames,
  coreCollectionNames,
  referenceCollectionNames,
  supportCollectionNames
} from '#/database/collection-names.js'
import { catalogueIndexes } from '#/database/indexes.js'
import { coreRecordSchemas } from '#/database/validators/core-records.js'
import { dataAssetSchema } from '#/database/validators/data-assets.js'
import { referenceValueSchemas } from '#/database/validators/reference-values.js'
import { supportSchemas } from '#/database/validators/support.js'

const schemas = {
  ...coreRecordSchemas,
  [collectionNames.dataAssets]: dataAssetSchema,
  ...referenceValueSchemas,
  ...supportSchemas
}

/**
 * @typedef {object} CatalogueCollection
 * @property {string} name
 * @property {{ $jsonSchema: object }} validator
 * @property {object[]} indexes
 */

/**
 * Every collection the service sets up, with its validator and indexes: the
 * 7 core, the 13 reference and the 3 support collections (data model,
 * sections 2, 4 and 5).
 * @type {ReadonlyArray<CatalogueCollection>}
 */
export const catalogueCollections = Object.freeze(
  [
    ...coreCollectionNames,
    ...referenceCollectionNames,
    ...supportCollectionNames
  ].map((name) =>
    Object.freeze({
      name,
      validator: { $jsonSchema: schemas[name] },
      indexes: catalogueIndexes[name]
    })
  )
)
