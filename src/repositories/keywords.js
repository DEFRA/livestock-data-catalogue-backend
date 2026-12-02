import { ReadPreference } from 'mongodb'

import { MAX_NAME_LENGTH } from '#/common/constants/limits.js'
import { collectionNames } from '#/database/collection-names.js'
import { keywordLanguageCodes } from '#/reference-data/internal-codes.js'
import { isDuplicateKeyOn } from '#/repositories/duplicate-keys.js'
import { idToText, newId } from '#/repositories/ids.js'
import {
  caseInsensitiveQueryOptions,
  sortedByTitleOptions
} from '#/repositories/query-options.js'
import {
  onlyShownFields,
  shownFieldsProjection
} from '#/repositories/shown-fields.js'
import { createdAttributes } from '#/repositories/system-attributes.js'

// Keywords describe data assets in any language (data model, section 3.7;
// S14). A keyword's name is unique ignoring case, which the unique index
// enforces, so "cattle" reuses "Cattle", and keywords are never changed or
// removed. Data assets link to them by internal ID.

const NAME = 'name'
// Sorts after every other character in the collation's root order (Unicode
// CLDR), so names from some text up to it are those that start with it
const AFTER_EVERY_CHARACTER = '\uFFFF'

// What the API shows: never who created it
const SHOWN_FIELDS = shownFieldsProjection([
  NAME,
  'languageCode',
  'systemCreatedDateTime'
])

function keywords(db) {
  return db.collection(collectionNames.keywords)
}

function toKeyword(document) {
  const { _id, ...fields } = onlyShownFields(document, SHOWN_FIELDS)
  return { id: idToText(_id), ...fields }
}

// Routes refuse noncharacters, such as U+FFFF, in any typed text; checked
// here too, so a search's upper bound always comes from this module
const NONCHARACTER = /\p{Noncharacter_Code_Point}/u

function assertName(name) {
  if (
    typeof name !== 'string' ||
    name.length > MAX_NAME_LENGTH ||
    NONCHARACTER.test(name)
  ) {
    throw new TypeError(
      "A keyword's name is text of 200 characters or fewer, with no noncharacters"
    )
  }
}

/**
 * A page of keywords, by name A to Z ignoring case, and how many there
 * are: every keyword, or those whose name starts with some text, ignoring
 * case, for suggestions (S14). The text is compared as text, never as a
 * pattern, with the same collation as the unique name index, which serves
 * both the count and the page. The collation compares base letters before
 * accents, so accents in the text are matched loosely: "cafe" suggests
 * "Café crème", and "café" suggests "cafeteria"
 * @param {import('mongodb').Db} db
 * @param {{ nameStart: string, skip: number, limit: number }} page
 *   `nameStart` empty for every keyword
 * @returns {Promise<{ total: number, keywords: object[] }>}
 */
export async function listKeywords(db, { nameStart, skip, limit }) {
  assertName(nameStart)

  const filter =
    nameStart === ''
      ? {}
      : {
          [NAME]: {
            $gte: nameStart,
            $lt: `${nameStart}${AFTER_EVERY_CHARACTER}`
          }
        }
  const total = await keywords(db).countDocuments(
    filter,
    caseInsensitiveQueryOptions()
  )

  if (skip >= total) {
    return { total, keywords: [] }
  }

  const documents = await keywords(db)
    .find(
      filter,
      sortedByTitleOptions(NAME, { projection: SHOWN_FIELDS, skip, limit })
    )
    .toArray()

  return { total, keywords: documents.map(toKeyword) }
}

// From the primary, so a keyword added a moment ago is found
async function findKeywordNamed(db, name) {
  const document = await keywords(db).findOne(
    { [NAME]: name },
    caseInsensitiveQueryOptions({
      projection: SHOWN_FIELDS,
      readPreference: ReadPreference.PRIMARY
    })
  )

  return document && toKeyword(document)
}

/**
 * Finds the keyword with this name, ignoring case, or adds it (S14, Q18,
 * Q19). An existing keyword keeps its own name and language, because the
 * language isn't part of the key. When 2 people add the same new keyword
 * at the same moment, the one whose insert the unique index refuses reads
 * and returns the other's, with no error (A6).
 * @param {import('mongodb').Db} db
 * @param {{ name: string, languageCode: string }} keyword
 * @param {{ userId: string, now: Date }} change who adds it, and when
 * @returns {Promise<{ added: boolean, keyword: object }>}
 */
export async function findOrAddKeyword(db, { name, languageCode }, change) {
  assertName(name)
  if (!keywordLanguageCodes.includes(languageCode)) {
    throw new TypeError("A keyword's language is en, cy, gd or ga")
  }

  const found = await findKeywordNamed(db, name)
  if (found) {
    return { added: false, keyword: found }
  }

  const document = {
    _id: newId(),
    [NAME]: name,
    languageCode,
    ...createdAttributes(change)
  }

  try {
    await keywords(db).insertOne(document)
  } catch (error) {
    if (!isDuplicateKeyOn(error, NAME)) {
      throw error
    }
    return {
      added: false,
      keyword: await keywordAddedMeanwhile(db, name, error)
    }
  }

  return { added: true, keyword: toKeyword(document) }
}

// The keyword someone else added after this request looked for it. The
// unique index only refuses a name that's saved, so it's there; if it
// somehow isn't, the refusal is thrown rather than an empty answer given
async function keywordAddedMeanwhile(db, name, refusal) {
  const keyword = await findKeywordNamed(db, name)

  if (!keyword) {
    throw refusal
  }
  return keyword
}
