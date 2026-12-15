import { collectionNames } from '#/database/collection-names.js'
import { isDuplicateKeyOn } from '#/repositories/duplicate-keys.js'
import { idToText, newId } from '#/repositories/ids.js'
import { readPageByName } from '#/repositories/pages.js'
import {
  SHOWN_SYSTEM_FIELDS,
  onlyShownFields,
  shownFieldsProjection
} from '#/repositories/shown-fields.js'
import { createdAndUpdatedAttributes } from '#/repositories/system-attributes.js'

const TITLE_NAME = 'titleName'
const DESCRIPTION = 'description'
const REQUIRED_FIELDS = Object.freeze([TITLE_NAME])
const FIELDS = Object.freeze([
  ...REQUIRED_FIELDS,
  'endpointReference',
  DESCRIPTION
])

const SHOWN_FIELDS = shownFieldsProjection([...FIELDS, ...SHOWN_SYSTEM_FIELDS])

function dataServices(db) {
  return db.collection(collectionNames.dataServices)
}

function toDataService(document) {
  const { _id, ...fields } = onlyShownFields(document, SHOWN_FIELDS)
  return { id: idToText(_id), ...fields }
}

function assertStorable(fields) {
  const names = Object.keys(fields)

  if (
    !REQUIRED_FIELDS.every((name) => Object.hasOwn(fields, name)) ||
    !names.every(
      (name) => FIELDS.includes(name) && typeof fields[name] === 'string'
    )
  ) {
    throw new TypeError(
      'A data service is a title and, optionally, an endpoint address and a description, as text'
    )
  }
}

export async function listDataServices(db, { skip, limit }) {
  const { total, documents } = await readPageByName(dataServices(db), {
    field: TITLE_NAME,
    projection: SHOWN_FIELDS,
    skip,
    limit
  })

  return { total, dataServices: documents.map(toDataService) }
}

export async function addDataService(db, fields, change) {
  assertStorable(fields)

  const document = {
    _id: newId(),
    ...fields,
    ...createdAndUpdatedAttributes(change)
  }

  try {
    await dataServices(db).insertOne(document)
  } catch (error) {
    if (isDuplicateKeyOn(error, TITLE_NAME)) {
      return { added: false }
    }
    throw error
  }

  return { added: true, dataService: toDataService(document) }
}
