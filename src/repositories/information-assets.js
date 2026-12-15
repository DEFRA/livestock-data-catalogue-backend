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

const NAME = 'name'
const TEXT_FIELDS = Object.freeze([NAME, 'retentionPeriodDescription'])
const CLASSIFICATION = 'securityClassificationCode'
const CLASSIFICATION_CODES = Object.freeze(codesOf(securityClassifications))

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

export async function listInformationAssets(db, { skip, limit }) {
  const { total, documents } = await readPageByName(informationAssets(db), {
    field: NAME,
    projection: SHOWN_FIELDS,
    skip,
    limit
  })

  return { total, informationAssets: documents.map(toInformationAsset) }
}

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
