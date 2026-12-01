import Hapi from '@hapi/hapi'

const USER_ID = '00000000-0000-4000-8000-000000000001'
const RECORD_ID = '00000000-0000-4000-8000-0000000000a1'
const LOG_LEVELS = [
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'silent'
]

// Captures what the service writes to stdout, as CDP's log sidecar reads it
function captureLogLines() {
  const lines = []
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    lines.push(...String(chunk).split('\n').filter(Boolean))
    return true
  })
  return lines
}

function auditLines(lines) {
  return lines
    .map((line) => JSON.parse(line))
    .filter((line) => line['log.level'] === 'audit')
}

const request = Object.freeze({
  auth: { credentials: { user: { id: USER_ID } } },
  headers: {}
})

// A fresh copy of the plugin, the audit events and the application logger,
// with these settings, as the service would load them at start-up
async function startAuditing(environment) {
  vi.resetModules()
  for (const [name, value] of Object.entries(environment)) {
    vi.stubEnv(name, value)
  }
  const { auditing } = await import('#/plugins/audit.js')
  const auditEvents = await import('#/common/helpers/logging/audit-events.js')
  const { createLogger } = await import('#/common/helpers/logging/logger.js')
  const { config } = await import('#/config.js')
  const server = Hapi.server()
  await server.register({ plugin: auditing, options: config.get('audit') })
  return { auditEvents, logger: createLogger() }
}

describe('#auditing', () => {
  let lines

  beforeEach(() => {
    lines = captureLogLines()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  test.each(LOG_LEVELS)(
    'writes audit events with LOG_LEVEL %s, because they have their own level (BD18)',
    async (level) => {
      const { auditEvents } = await startAuditing({
        LOG_ENABLED: 'true',
        LOG_FORMAT: 'ecs',
        LOG_LEVEL: level,
        CDP_AUDIT_ENABLED: 'true'
      })

      auditEvents.auditChangeSaved(request, {
        action: 'organisation-created',
        message: 'Organisation created',
        roleCode: 'CATALOGUE_ADMINISTRATOR',
        subject: { organisation: { id: RECORD_ID } }
      })

      expect(auditLines(lines)).toEqual([
        expect.objectContaining({
          'log.level': 'audit',
          msg: 'Organisation created',
          event: expect.objectContaining({ action: 'organisation-created' }),
          user: { id: USER_ID, roles: ['CATALOGUE_ADMINISTRATOR'] },
          organisation: { id: RECORD_ID }
        })
      ])
    }
  )

  test('writes audit events with logging turned off', async () => {
    const { auditEvents } = await startAuditing({
      LOG_ENABLED: 'false',
      LOG_FORMAT: 'ecs',
      CDP_AUDIT_ENABLED: 'true'
    })

    auditEvents.auditSecurityEvent(request, {
      category: ['web'],
      reason: 'ERR_RATE_LIMIT_REACHED',
      message: 'Rate limit reached'
    })

    expect(auditLines(lines)).toHaveLength(1)
  })

  test('writes application log lines and audit events to one destination, each line whole', async () => {
    const { auditEvents, logger } = await startAuditing({
      LOG_ENABLED: 'true',
      LOG_FORMAT: 'ecs',
      LOG_LEVEL: 'info',
      CDP_AUDIT_ENABLED: 'true'
    })

    logger.info('Before the audit event')
    auditEvents.auditSecurityEvent(request, {
      category: ['web'],
      reason: 'FORBIDDEN',
      message: 'Access refused'
    })
    logger.info('After the audit event')

    expect(
      lines.map((line) => {
        const { message, msg } = JSON.parse(line)
        return message ?? msg
      })
    ).toEqual([
      'Before the audit event',
      'Access refused',
      'After the audit event'
    ])
  })

  test('writes no audit events when CDP_AUDIT_ENABLED is false', async () => {
    const { auditEvents } = await startAuditing({
      LOG_ENABLED: 'true',
      LOG_FORMAT: 'ecs',
      LOG_LEVEL: 'info',
      CDP_AUDIT_ENABLED: 'false'
    })

    auditEvents.auditSecurityEvent(request, {
      category: ['web'],
      reason: 'FORBIDDEN',
      message: 'Access refused'
    })

    expect(auditLines(lines)).toEqual([])
  })

  test('still writes audit events with pino-pretty logs, for local development', async () => {
    const { auditEvents } = await startAuditing({
      LOG_ENABLED: 'true',
      LOG_FORMAT: 'pino-pretty',
      LOG_LEVEL: 'info',
      CDP_AUDIT_ENABLED: 'true'
    })

    auditEvents.auditSecurityEvent(request, {
      category: ['web'],
      reason: 'FORBIDDEN',
      message: 'Access refused'
    })

    expect(auditLines(lines)).toHaveLength(1)
  })
})
