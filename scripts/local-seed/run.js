import { MongoClient } from 'mongodb'

import { config } from '#/config.js'
import { identifierAfter } from '#/domain/identifiers.js'

import { environmentRefusal, mongoUriRefusal, serverRefusal } from './guard.js'
import { exitCodes, seedOutput } from './output.js'
import { seedLocalCatalogue, seedOutcomes } from './seed.js'

// A local MongoDB answers at once, so a missing one is reported quickly,
// unless the URI sets its own wait
const SERVER_SELECTION_TIMEOUT_MILLISECONDS = 5000

function connectOptionsFor(mongoUri) {
  return mongoUri.includes('serverSelectionTimeoutMS')
    ? {}
    : { serverSelectionTimeoutMS: SERVER_SELECTION_TIMEOUT_MILLISECONDS }
}

// `npm run seed:local`, once ENVIRONMENT is known to be local: reads the
// service's own settings, checks again it may seed, connects to the local
// MongoDB, seeds it, and says what happened. It only ever writes to the
// service's database there (MONGO_DATABASE).

// What the seed says when MongoDB can't be found: Compose's isn't running
const SERVER_SELECTION_ERROR = 'MongoServerSelectionError'
const START_COMPOSE_MONGODB =
  'Start the local MongoDB with `docker compose up -d mongodb` and try again'
const START_AGAIN =
  'To start again from the seed, remove the local database with `docker compose down --volumes`, then run `docker compose up -d mongodb` and the seed again'

function countsOf(counts) {
  return Object.entries(counts)
    .map(([collection, count]) => `${count} ${collection}`)
    .join(', ')
}

function report(output, result, databaseName) {
  if (result.outcome === seedOutcomes.seeded) {
    output.info(
      `Seeded ${databaseName} with made-up data: ${countsOf(result.counts)}. The next data asset created gets ${identifierAfter(result.highestIdentifier)}`
    )
    return exitCodes.seeded
  }

  if (result.outcome === seedOutcomes.notNew) {
    output.error(
      `Nothing seeded: ${databaseName} already holds catalogue records, or has issued a data asset identifier, and the seed only loads a new catalogue. ${START_AGAIN}`
    )
    return exitCodes.notSeeded
  }

  output.error('Nothing seeded: the seed data breaks these rules:')
  for (const problem of result.problems) {
    output.error(`- ${problem}`)
  }
  return exitCodes.notSeeded
}

// Only the error's type and code, and the seed's own message for its own
// error: MongoDB's messages can hold values from the database
function describe(error) {
  if (error.name === 'SeedDataError') {
    return error.message
  }
  if (error.name === SERVER_SELECTION_ERROR) {
    return `MongoDB could not be reached. ${START_COMPOSE_MONGODB}`
  }
  return [error.name, error.code].filter(Boolean).join(' ')
}

async function seedWith(client, output, now) {
  const databaseName = config.get('mongo.databaseName')
  const db = client.db(databaseName)

  const refusal = serverRefusal(await db.command({ hello: 1 }))
  if (refusal) {
    output.error(refusal)
    return exitCodes.notSeeded
  }

  output.info(`Seeding ${databaseName} with made-up data`)
  const result = await seedLocalCatalogue({ client, db, logger: output, now })
  return report(output, result, databaseName)
}

/**
 * Seeds the local catalogue with made-up data, as `npm run seed:local`
 * does, after checking again that it's a local environment and a local
 * MongoDB. Never throws: every failure is reported, and gives exit code 1.
 * @param {object} running
 * @param {{ write: Function }} running.stdout
 * @param {{ write: Function }} running.stderr
 * @param {() => Date} [running.now] the clock
 * @returns {Promise<number>} the exit code: 0 when it seeded
 */
export async function runLocalSeed({ stdout, stderr, now = () => new Date() }) {
  const output = seedOutput({ stdout, stderr })
  const mongoUri = config.get('mongo.mongoUrl')
  const refusal =
    environmentRefusal(config.get('cdpEnvironment')) ??
    mongoUriRefusal(mongoUri)

  if (refusal) {
    output.error(refusal)
    return exitCodes.notSeeded
  }

  let client
  try {
    client = await MongoClient.connect(mongoUri, connectOptionsFor(mongoUri))
    return await seedWith(client, output, now())
  } catch (error) {
    output.error(`Seeding failed: ${describe(error)}`)
    return exitCodes.notSeeded
  } finally {
    await client?.close()
  }
}
