import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { MongoClient } from 'mongodb'

import { refusals } from './guard.js'

// The seed as `npm run seed:local` runs it, with the service's settings
// read from the environment each time, and what it writes captured

function streams() {
  const lines = { stdout: [], stderr: [] }
  const capture = (name) => ({
    write: (chunk) =>
      lines[name].push(...String(chunk).split('\n').filter(Boolean))
  })
  return { lines, stdout: capture('stdout'), stderr: capture('stderr') }
}

function withEnvironment(environment) {
  vi.resetModules()
  for (const [name, value] of Object.entries(environment)) {
    vi.stubEnv(name, value)
  }
}

async function runMain(environment = {}) {
  withEnvironment(environment)
  const { main } = await import('./main.js')
  const { lines, stdout, stderr } = streams()
  const exitCode = await main({ stdout, stderr })
  return { exitCode, ...lines }
}

const SEED_SCRIPT = fileURLToPath(new URL('../seed-local.js', import.meta.url))

// Runs the script as `npm run seed:local` does, in its own process, with
// only these environment variables
async function runScript(environment) {
  try {
    const { stdout, stderr } = await promisify(execFile)(
      process.execPath,
      [SEED_SCRIPT],
      { env: { PATH: process.env.PATH, ...environment } }
    )
    return { exitCode: 0, stdout, stderr }
  } catch (error) {
    return { exitCode: error.code, stdout: error.stdout, stderr: error.stderr }
  }
}

// A MongoDB client that never reaches a server, answering `hello` as told
function standInClient(command) {
  const client = {
    db: () => ({ command }),
    close: vi.fn()
  }
  vi.spyOn(MongoClient, 'connect').mockResolvedValue(client)
  return client
}

describe('#npm run seed:local', () => {
  let databaseName

  beforeEach(() => {
    databaseName = `test-${randomUUID()}`
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    vi.doUnmock('./seed.js')
    const client = await MongoClient.connect(process.env.MONGO_URI)
    await client.db(databaseName).dropDatabase()
    await client.close()
  })

  describe('Where it refuses to run', () => {
    test.each([
      ['missing', undefined],
      ['dev', 'dev'],
      ['prod', 'prod']
    ])(
      'It refuses, before reading any settings, when ENVIRONMENT is %s',
      async (_name, environment) => {
        const connect = vi.spyOn(MongoClient, 'connect')

        expect(await runMain({ ENVIRONMENT: environment })).toEqual({
          exitCode: 1,
          stdout: [],
          stderr: [refusals.environment]
        })
        expect(connect).not.toHaveBeenCalled()
      }
    )

    test.each([
      ['another host', 'mongodb://db.example.com:27017/'],
      [
        'credentials',
        'mongodb://seed-user:not-a-real-password@localhost:27017/'
      ],
      ['an SRV record', 'mongodb+srv://localhost/'],
      [
        'a host name that starts with localhost',
        'mongodb://localhost.example.com:27017/'
      ]
    ])(
      'It refuses, without connecting, when MONGO_URI names %s',
      async (_name, uri) => {
        const connect = vi.spyOn(MongoClient, 'connect')

        const { exitCode, stdout, stderr } = await runMain({
          ENVIRONMENT: 'local',
          MONGO_URI: uri
        })

        expect(exitCode).toBe(1)
        expect(stdout).toEqual([])
        expect(stderr).toEqual([
          expect.stringMatching(/^Seeding refused: MONGO_URI/)
        ])
        expect(stderr.join()).not.toMatch(/not-a-real-password/)
        expect(connect).not.toHaveBeenCalled()
      }
    )

    test("It checks the service's own settings again, before connecting", async () => {
      withEnvironment({ MONGO_DATABASE: databaseName })
      const { runLocalSeed } = await import('./run.js')
      const { config } = await import('#/config.js')
      config.set('cdpEnvironment', 'dev')
      const connect = vi.spyOn(MongoClient, 'connect')
      const { lines, stdout, stderr } = streams()

      expect(await runLocalSeed({ stdout, stderr })).toBe(1)
      expect(lines.stderr).toEqual([refusals.environment])
      expect(connect).not.toHaveBeenCalled()
    })

    test('It refuses when the server says its replica set is on another computer', async () => {
      const client = standInClient(async () => ({
        setName: 'rs0',
        hosts: ['db.example.com:27017']
      }))

      expect(await runMain({ MONGO_DATABASE: databaseName })).toEqual({
        exitCode: 1,
        stdout: [],
        stderr: [refusals.server]
      })
      expect(client.close).toHaveBeenCalled()
    })
  })

  describe('The script itself', () => {
    test('It refuses, with exit code 1, when ENVIRONMENT is missing', async () => {
      expect(await runScript({})).toEqual({
        exitCode: 1,
        stdout: '',
        stderr: `${refusals.environment}\n`
      })
    })

    test('It refuses, with exit code 1, when MONGO_URI names another computer', async () => {
      expect(
        await runScript({
          ENVIRONMENT: 'local',
          MONGO_URI: 'mongodb://db.example.com:27017/'
        })
      ).toEqual({ exitCode: 1, stdout: '', stderr: `${refusals.host}\n` })
    })
  })

  describe('Seeding the local MongoDB', () => {
    test('It seeds a new local catalogue, and says the next identifier is DA1111G', async () => {
      const { exitCode, stdout, stderr } = await runMain({
        MONGO_DATABASE: databaseName
      })

      expect(exitCode).toBe(0)
      expect(stderr).toEqual([])
      expect(stdout).toEqual(
        expect.arrayContaining([
          `Seeding ${databaseName} with made-up data`,
          'Database set up',
          `Seeded ${databaseName} with made-up data: 8 organisations, 7 people, 2 deliveryGroups, 2 dataServices, 2 informationAssets, 19 keywords, 14 dataAssets. The next data asset created gets DA1111G`
        ])
      )
    })

    test('Run twice, it seeds nothing the second time, and says how to start again', async () => {
      await runMain({ MONGO_DATABASE: databaseName })

      const { exitCode, stderr } = await runMain({
        MONGO_DATABASE: databaseName
      })

      expect(exitCode).toBe(1)
      expect(stderr).toEqual([
        expect.stringContaining(
          `Nothing seeded: ${databaseName} already holds catalogue records`
        )
      ])
      expect(stderr[0]).toContain('docker compose down --volumes')
    })
  })

  describe('When it fails', () => {
    test('It never shows an invalid setting, which could be a value', async () => {
      const { exitCode, stdout, stderr } = await runMain({
        LOG_LEVEL: 'example-not-a-level'
      })

      expect(exitCode).toBe(1)
      expect(stdout).toEqual([])
      expect(stderr).toEqual([
        'Not seeded: the service settings are invalid. Check the .env file and the environment variables'
      ])
    })

    test('It says how to start MongoDB when it cannot reach it', async () => {
      const { exitCode, stderr } = await runMain({
        MONGO_URI:
          'mongodb://127.0.0.1:1/?directConnection=true&serverselectiontimeoutms=200'
      })

      expect(exitCode).toBe(1)
      expect(stderr).toEqual([
        'Seeding failed: MongoDB could not be reached. Start the local MongoDB with `docker compose up -d mongodb` and try again'
      ])
    })

    test("It gives only an error's type and code, never its message", async () => {
      const client = standInClient(async () => {
        const error = new Error('Example: a message holding database values')
        error.name = 'MongoServerError'
        error.code = 13
        throw error
      })

      expect(await runMain({ MONGO_DATABASE: databaseName })).toEqual({
        exitCode: 1,
        stdout: [],
        stderr: ['Seeding failed: MongoServerError 13']
      })
      expect(client.close).toHaveBeenCalled()
    })

    test("It gives the seed data's own errors in full", async () => {
      vi.doMock('./seed.js', async (importOriginal) => {
        const { SeedDataError } = await import('./conversion.js')
        return {
          ...(await importOriginal()),
          seedLocalCatalogue: async () => {
            throw new SeedDataError('Example: a link the seed data lacks')
          }
        }
      })

      const { exitCode, stderr } = await runMain({
        MONGO_DATABASE: databaseName
      })

      expect(exitCode).toBe(1)
      expect(stderr).toEqual([
        'Seeding failed: Example: a link the seed data lacks'
      ])
    })

    test('It lists every rule the seed data breaks', async () => {
      vi.doMock('./seed.js', async (importOriginal) => {
        const original = await importOriginal()
        return {
          ...original,
          seedLocalCatalogue: async () => ({
            outcome: original.seedOutcomes.rulesBroken,
            problems: ['Example: the first problem', 'Example: the second']
          })
        }
      })

      const { exitCode, stderr } = await runMain({
        MONGO_DATABASE: databaseName
      })

      expect(exitCode).toBe(1)
      expect(stderr).toEqual([
        'Nothing seeded: the seed data breaks these rules:',
        '- Example: the first problem',
        '- Example: the second'
      ])
    })

    test('It passes on the set-up warnings', async () => {
      vi.doMock('./seed.js', async (importOriginal) => {
        const original = await importOriginal()
        return {
          ...original,
          seedLocalCatalogue: async ({ logger }) => {
            logger.warn({ event: {} }, 'Example: a set-up warning')
            logger.error({ error: {} }, 'Example: a set-up error')
            return { outcome: original.seedOutcomes.notNew }
          }
        }
      })

      const { stderr } = await runMain({ MONGO_DATABASE: databaseName })

      expect(stderr.slice(0, 2)).toEqual([
        'Example: a set-up warning',
        'Example: a set-up error'
      ])
    })
  })
})
