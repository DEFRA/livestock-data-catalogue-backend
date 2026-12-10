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

// Data services deliver distributions, such as an API (data model, section
// 3.5; S24). A data steward adds one with its title, which is needed to
// save, and, optionally, an endpoint address and a description (the
// endpoint is optional in the logical model V0.11, LDATSPR-69; it was
// mandatory from Q33 to then). Titles are unique ignoring case, which
// the unique index enforces. They're never changed or removed in Phase 1
// (BQ5). Distributions link to them by internal ID. Service Type is
// dropped (Q33).

const TITLE_NAME = 'titleName'
const DESCRIPTION = 'description'
const REQUIRED_FIELDS = Object.freeze([TITLE_NAME])
const FIELDS = Object.freeze([
  ...REQUIRED_FIELDS,
  'endpointReference',
  DESCRIPTION
])

// What the API shows: never who created or changed it
const SHOWN_FIELDS = shownFieldsProjection([...FIELDS, ...SHOWN_SYSTEM_FIELDS])

function dataServices(db) {
  return db.collection(collectionNames.dataServices)
}

function toDataService(document) {
  const { _id, ...fields } = onlyShownFields(document, SHOWN_FIELDS)
  return { id: idToText(_id), ...fields }
}

// Routes validate what users send, but the fields are checked here too, so
// only a data service's own values, as text, can reach the database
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

/**
 * A page of data services, by title A to Z ignoring case, which the
 * unique title index serves, and how many there are.
 * @param {import('mongodb').Db} db
 * @param {{ skip: number, limit: number }} page
 * @returns {Promise<{ total: number, dataServices: object[] }>}
 */
export async function listDataServices(db, { skip, limit }) {
  const { total, documents } = await readPageByName(dataServices(db), {
    field: TITLE_NAME,
    projection: SHOWN_FIELDS,
    skip,
    limit
  })

  return { total, dataServices: documents.map(toDataService) }
}

/**
 * Adds a data service, unless its title is in use, ignoring case: the
 * unique index decides when 2 people add the same title at once. Any other
 * failure is thrown.
 * @param {import('mongodb').Db} db
 * @param {{ titleName: string, endpointReference?: string, description?: string }} fields
 * @param {{ userId: string, now: Date }} change who adds it, and when
 * @returns {Promise<{ added: true, dataService: object } | { added: false }>}
 */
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
