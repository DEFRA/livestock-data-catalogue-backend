// Shared set-up for the data asset route tests: a server with test-signed
// tokens, the Microsoft Graph stand-in and ECS logs captured from stdout,
// made-up users, and made-up records inserted straight into the database.
// No real people or catalogue data.
import { randomUUID } from 'node:crypto'

import { roles } from '#/common/constants/roles.js'
import { collectionNames } from '#/database/collection-names.js'
import {
  BEFORE_FIRST_IDENTIFIER,
  DATA_ASSET_IDENTIFIER_SEQUENCE
} from '#/database/identifier-sequence.js'
import { idFromText, newId } from '#/repositories/ids.js'
import { entraEnv, signAccessToken } from '#test/helpers/access-tokens.js'
import { validDocument } from '#test/helpers/catalogue-documents.js'
import { serveEntraAndGraph } from '#test/helpers/microsoft-graph-stub.js'

export const JSON_API = 'application/vnd.api+json'
export const LIST_ADDRESS = '/v1/data-assets'

export const CREATE = Object.freeze({ method: 'POST', path: LIST_ADDRESS })
export const READ = Object.freeze({
  method: 'GET',
  path: `${LIST_ADDRESS}/{dataAssetIdentifier}`
})
export const DELETE = Object.freeze({
  method: 'DELETE',
  path: `${LIST_ADDRESS}/{dataAssetIdentifier}`
})

const LIMIT_FOR_TESTS = '10000'
const SHORT_TIMEOUT_MILLISECONDS = '50'

function user(number, userRoles, name) {
  return Object.freeze({
    oid: `00000000-0000-4000-8000-0000000000${number}`,
    roles: userRoles,
    name,
    email: `${name.toLowerCase().replaceAll(' ', '.')}@example.gov.uk`
  })
}

/** Made-up users, each with their own Entra Object ID and roles. */
export const users = Object.freeze({
  steward: user('a1', [roles.dataSteward], 'Example Steward'),
  otherSteward: user('a2', [roles.dataSteward], 'Example Other Steward'),
  unregisteredSteward: user('a3', [roles.dataSteward], 'Example Newcomer'),
  administrator: user('a4', [roles.administrator], 'Example Administrator'),
  administratorAndSteward: user(
    'a5',
    [roles.administrator, roles.dataSteward],
    'Example Administrator Steward'
  ),
  catalogueUser: user('a6', [roles.catalogueUser], 'Example Reader'),
  dataOwnerOnly: user('a7', [roles.dataOwner], 'Example Owner Role'),
  owner: user('a8', [roles.dataSteward], 'Example Owner'),
  creator: user('a9', [roles.catalogueUser], 'Example Creator')
})

// Everyone but the unregistered steward and the reader is registered
const REGISTERED = Object.freeze([
  'steward',
  'otherSteward',
  'administratorAndSteward',
  'owner',
  'creator',
  'administrator'
])

// The records the service adds at start-up (src/database/starting-records.js)
// are removed, so each test file starts with an empty catalogue, as its tests
// assume, and the first identifier issued is DA11111. The one-off changes
// stay recorded, so they never come back
async function clearStartingRecords(db) {
  await Promise.all(
    [
      collectionNames.organisations,
      collectionNames.deliveryGroups,
      collectionNames.dataServices,
      collectionNames.informationAssets,
      collectionNames.keywords,
      collectionNames.dataAssets,
      collectionNames.dataAssetChanges
    ].map((name) => db.collection(name).deleteMany({}))
  )
  await db
    .collection(collectionNames.identifierSequences)
    .updateOne(
      { name: DATA_ASSET_IDENTIFIER_SEQUENCE },
      { $set: { lastIssuedNumber: BEFORE_FIRST_IDENTIFIER } }
    )
}

/**
 * Starts the service with test-signed tokens, ECS logs and audit events
 * on stdout, high rate limits, and the Microsoft Graph stand-in. The
 * starting records it adds at start-up are removed, unless
 * `keepStartingRecords` is true.
 * @param {Record<string, string>} [environment] settings to change
 * @param {{ keepStartingRecords?: boolean }} [options]
 */
export async function startDataAssetServer(
  environment = {},
  { keepStartingRecords = false } = {}
) {
  vi.resetModules()
  for (const [name, value] of Object.entries({
    ...entraEnv,
    MONGO_DATABASE: `test-${randomUUID()}`,
    RATE_LIMIT_SEARCHES_PER_MINUTE: LIMIT_FOR_TESTS,
    RATE_LIMIT_CHANGES_PER_MINUTE: LIMIT_FOR_TESTS,
    RATE_LIMIT_KEYWORDS_PER_MINUTE: LIMIT_FOR_TESTS,
    MICROSOFT_GRAPH_TIMEOUT_MILLISECONDS: SHORT_TIMEOUT_MILLISECONDS,
    ENTRA_TOKEN_TIMEOUT_MILLISECONDS: SHORT_TIMEOUT_MILLISECONDS,
    LOG_ENABLED: 'true',
    LOG_FORMAT: 'ecs',
    LOG_LEVEL: 'info',
    CDP_AUDIT_ENABLED: 'true',
    ...environment
  })) {
    vi.stubEnv(name, value)
  }
  const stub = await serveEntraAndGraph()
  const { createServer } = await import('#/server.js')
  const server = await createServer()
  await server.initialize()
  if (!keepStartingRecords) {
    await clearStartingRecords(server.db)
  }
  return { server, stub }
}

export async function stopDataAssetServer(server) {
  await server.db.dropDatabase()
  await server.stop({ timeout: 0 })
  vi.unstubAllEnvs()
  globalThis.fetchMock.resetMocks()
}

/**
 * Captures what the service writes to stdout, as CDP's log sidecar reads
 * it: log lines and audit events.
 * @returns {string[]}
 */
export function captureStdout() {
  const lines = []
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    lines.push(...String(chunk).split('\n').filter(Boolean))
    return true
  })
  return lines
}

/** The audit events among captured lines. */
export function auditEventsIn(lines) {
  return lines
    .map((line) => JSON.parse(line))
    .filter((line) => line['log.level'] === 'audit')
}

/** The log lines with this message among captured lines. */
export function logLinesIn(lines, message) {
  return lines
    .map((line) => JSON.parse(line))
    .filter((line) => line.message === message)
}

/**
 * Sends requests as one of the made-up users, or with no token.
 * @param {import('@hapi/hapi').Server} server
 */
export function sender(server) {
  return async function send({ method, url, as, payload, headers = {} }) {
    const authorization = as
      ? {
          authorization: `Bearer ${await signAccessToken({
            claims: { oid: as.oid, roles: as.roles }
          })}`
        }
      : {}

    return server.inject({
      method,
      url,
      headers: {
        accept: JSON_API,
        ...(payload !== undefined && { 'content-type': JSON_API }),
        ...authorization,
        ...headers
      },
      ...(payload !== undefined && { payload: JSON.stringify(payload) })
    })
  }
}

/**
 * Adds a made-up organisation and registers the made-up users, as a
 * catalogue administrator would have, and gives them names in the Graph
 * stand-in.
 * @returns {Promise<{ organisationId: string, personIds: Record<string, string> }>}
 */
export async function seedOrganisationAndPeople(db, stub) {
  const organisation = {
    ...validDocument(collectionNames.organisations),
    name: `Example Agency ${randomUUID()}`
  }
  delete organisation.parentOrganisationId
  await db.collection(collectionNames.organisations).insertOne(organisation)

  const personIds = {}
  for (const key of REGISTERED) {
    const person = {
      ...validDocument(collectionNames.people),
      entraObjectId: users[key].oid,
      organisationId: organisation._id
    }
    await db.collection(collectionNames.people).insertOne(person)
    personIds[key] = person._id.toHexString()
  }

  for (const { oid, name, email } of Object.values(users)) {
    stub.addUser(oid, name, email)
  }

  return { organisationId: organisation._id.toHexString(), personIds }
}

/** Empties the data asset collections, and restarts the identifier sequence. */
export async function resetDataAssets(db, lastIssuedNumber = -1) {
  await db.collection(collectionNames.dataAssets).deleteMany({})
  await db.collection(collectionNames.dataAssetChanges).deleteMany({})
  await db
    .collection(collectionNames.identifierSequences)
    .updateOne(
      { name: DATA_ASSET_IDENTIFIER_SEQUENCE },
      { $set: { lastIssuedNumber } }
    )
}

const day = (text) => new Date(`${text}T00:00:00.000Z`)

/**
 * A governance assignment as stored, for a made-up data asset.
 * @param {string} personId internal ID, as text
 * @param {'DATA_OWNER' | 'DATA_STEWARD'} governanceRoleCode
 * @param {{ from?: string, to?: string, withdrawn?: boolean }} [period]
 */
export function storedAssignment(personId, governanceRoleCode, period = {}) {
  return {
    _id: newId(),
    personId: idFromText(personId),
    governanceRoleCode,
    effectiveFromDate: day(period.from ?? '2026-01-01'),
    ...(period.to && { effectiveToDate: day(period.to) }),
    ...(period.withdrawn && { withdrawnFlag: true })
  }
}

/**
 * A made-up data asset as stored, in a publication state, owned by an
 * organisation, with only the fields to save unless more are given.
 * @param {object} fields
 * @param {string} fields.identifier
 * @param {string} fields.organisationId internal ID, as text
 * @param {string} [fields.publicationStateCode]
 */
export function storedDataAsset({
  identifier,
  organisationId,
  publicationStateCode = 'PUBLISHED',
  ...fields
}) {
  const document = validDocument(collectionNames.dataAssets)

  return {
    _id: newId(),
    identifier,
    titleName: `Example data asset ${identifier}`,
    description: 'A made-up data asset',
    organisationId: idFromText(organisationId),
    publicationStateCode,
    metadataDate: day('2026-11-01'),
    reviewFrequencyMonthQuantity: 12,
    governanceAssignments: [],
    systemCreatedDateTime: document.systemCreatedDateTime,
    systemCreatedByUserId: document.systemCreatedByUserId,
    systemUpdatedDateTime: document.systemUpdatedDateTime,
    systemUpdatedByUserId: document.systemUpdatedByUserId,
    systemRevisionNumber: 1,
    systemSearchWords: ['example'],
    systemSearchTitleWords: ['example'],
    systemSearchKeywordWords: [],
    ...fields
  }
}

/** Inserts made-up data assets straight into the database. */
export async function insertDataAssets(db, ...documents) {
  await db.collection(collectionNames.dataAssets).insertMany(documents)
}

/** A made-up business date, as stored. */
export { day }
