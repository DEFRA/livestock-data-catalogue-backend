import { collectionNames } from '#/database/collection-names.js'
import { securityClassifications } from '#/reference-data/code-lists.js'
import { codesOf } from '#/reference-data/frozen-list.js'
import { isDuplicateKeyOn } from '#/repositories/duplicate-keys.js'
import { idToText, newId } from '#/repositories/ids.js'
import { readPageByName } from '#/repositories/pages.js'
import {
  SHOWN_SYSTEM_FIELDS,
  onlyShownFields,
  shownFieldsProjection
} from '#/repositories/shown-fields.js'
import { createdAndUpdatedAttributes } from '#/repositories/system-attributes.js'

// Information assets give the data assets that link to them their security
// classification and retention period (data model, section 3.6; S25). A
// data steward can add a basic one until Phase 1a adds owners, risks,
// controls and reviews (prototype D32). Names are unique ignoring case,
// which the unique index enforces. They're never changed or removed in
// Phase 1 (BQ5). Data assets link to them by internal ID.

const NAME = 'name'
const TEXT_FIELDS = Object.freeze([NAME, 'retentionPeriodDescription'])
const CLASSIFICATION = 'securityClassificationCode'
const CLASSIFICATION_CODES = Object.freeze(codesOf(securityClassifications))

// What the API shows: never who created or changed it
const SHOWN_FIELDS = shownFieldsProjection([
  ...TEXT_FIELDS,
  CLASSIFICATION,
  ...SHOWN_SYSTEM_FIELDS
])

function informationAssets(db) {
  return db.collection(collectionNames.informationAssets)
}

function toInformationAsset(document) {
  const { _id, ...fields } = onlyShownFields(document, SHOWN_FIELDS)
  return { id: idToText(_id), ...fields }
}

// Routes validate what users send, but the fields are checked here too, so
// only an information asset's own values can reach the database
function assertStorable(fields) {
  const names = Object.keys(fields)
  const expected = [...TEXT_FIELDS, CLASSIFICATION]

  if (
    names.length !== expected.length ||
    !expected.every((name) => Object.hasOwn(fields, name)) ||
    !TEXT_FIELDS.every((name) => typeof fields[name] === 'string') ||
    !CLASSIFICATION_CODES.includes(fields[CLASSIFICATION])
  ) {
    throw new TypeError(
      'An information asset is a name, a retention period and a security classification code'
    )
  }
}

/**
 * A page of information assets, by name A to Z ignoring case, which the
 * unique name index serves, and how many there are.
 * @param {import('mongodb').Db} db
 * @param {{ skip: number, limit: number }} page
 * @returns {Promise<{ total: number, informationAssets: object[] }>}
 */
export async function listInformationAssets(db, { skip, limit }) {
  const { total, documents } = await readPageByName(informationAssets(db), {
    field: NAME,
    projection: SHOWN_FIELDS,
    skip,
    limit
  })

  return { total, informationAssets: documents.map(toInformationAsset) }
}

/**
 * Adds an information asset, unless its name is in use, ignoring case.
 * Any other failure is thrown.
 * @param {import('mongodb').Db} db
 * @param {{ name: string, retentionPeriodDescription: string, securityClassificationCode: string }} fields
 * @param {{ userId: string, now: Date }} change who adds it, and when
 * @returns {Promise<{ added: true, informationAsset: object } | { added: false }>}
 */
export async function addInformationAsset(db, fields, change) {
  assertStorable(fields)

  const document = {
    _id: newId(),
    ...fields,
    ...createdAndUpdatedAttributes(change)
  }

  try {
    await informationAssets(db).insertOne(document)
  } catch (error) {
    if (isDuplicateKeyOn(error, NAME)) {
      return { added: false }
    }
    throw error
  }

  return { added: true, informationAsset: toInformationAsset(document) }
}
