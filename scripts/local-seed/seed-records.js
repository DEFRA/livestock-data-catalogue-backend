import { readFile } from 'node:fs/promises'

import { recordSchemas } from './record-schemas.js'

// The made-up records the local seed loads, one JSON file for each
// collection, as the prototype holds them (see data/README.md)

const DATA_DIRECTORY = new URL('./data/', import.meta.url)

const SEED_FILES = Object.freeze({
  organisations: 'organisations.json',
  people: 'people.json',
  deliveryGroups: 'delivery-groups.json',
  dataServices: 'data-services.json',
  informationAssets: 'information-assets.json',
  keywords: 'keywords.json',
  dataAssets: 'data-assets.json'
})

// Checked as they are: text already trimmed and normalised, so nothing is
// changed on the way in, and every problem reported at once
const CHECK_OPTIONS = Object.freeze({ abortEarly: false, convert: false })

/**
 * Reads every seed file.
 * @param {URL} [directory] where the files are: the seed's own data
 * @returns {Promise<Record<string, object[]>>} the records, by the
 *   collection they're loaded into
 */
export async function readSeedRecords(directory = DATA_DIRECTORY) {
  const entries = await Promise.all(
    Object.entries(SEED_FILES).map(async ([collection, file]) => [
      collection,
      JSON.parse(await readFile(new URL(file, directory), 'utf8'))
    ])
  )

  return Object.fromEntries(entries)
}

/**
 * What's wrong with the seed records' fields, if anything: each field
 * checked as the API checks what users send, and any field the seed
 * doesn't know.
 * @param {Record<string, unknown>} records by collection
 * @returns {string[]} one line for each problem, naming the collection
 */
export function recordProblems(records) {
  return Object.entries(recordSchemas).flatMap(([collection, schema]) => {
    const { error } = schema.validate(records[collection], CHECK_OPTIONS)
    return (error?.details ?? []).map(
      ({ message }) => `${collection}: ${message}`
    )
  })
}
