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

const NAME = 'name'
const AFTER_EVERY_CHARACTER = '\uFFFF'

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

async function keywordAddedMeanwhile(db, name, refusal) {
  const keyword = await findKeywordNamed(db, name)

  if (!keyword) {
    throw refusal
  }
  return keyword
}
