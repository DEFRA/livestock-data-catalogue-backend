import {
  API_CLIENT_ID as CLIENT_ID,
  TENANT_ID,
  UI_CLIENT_ID
} from '#test/helpers/access-tokens.js'

const SECOND_UI_CLIENT_ID = 'dddddddd-eeee-4fff-8000-111111111111'

async function loadConfig(env) {
  vi.resetModules()
  for (const [name, value] of Object.entries(env)) {
    vi.stubEnv(name, value)
  }
  const { config } = await import('#/config.js')
  return config
}

describe('#config Microsoft Entra ID settings', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  test('refuses to start in production without a tenant ID, client ID or allowed client IDs', async () => {
    await expect(
      loadConfig({
        NODE_ENV: 'production',
        ENTRA_TENANT_ID: '',
        ENTRA_CLIENT_ID: '',
        ENTRA_ALLOWED_CLIENT_IDS: ''
      })
    ).rejects.toThrow(
      'Microsoft Entra ID is not configured: set ENTRA_TENANT_ID, ENTRA_CLIENT_ID, ENTRA_ALLOWED_CLIENT_IDS'
    )
  })

  test.each([
    ['ENTRA_TENANT_ID', { ENTRA_TENANT_ID: '' }],
    ['ENTRA_CLIENT_ID', { ENTRA_CLIENT_ID: '' }],
    ['ENTRA_ALLOWED_CLIENT_IDS', { ENTRA_ALLOWED_CLIENT_IDS: ' , ' }]
  ])('refuses to start in production without %s', async (name, missing) => {
    await expect(
      loadConfig({
        NODE_ENV: 'production',
        ENTRA_TENANT_ID: TENANT_ID,
        ENTRA_CLIENT_ID: CLIENT_ID,
        ENTRA_ALLOWED_CLIENT_IDS: UI_CLIENT_ID,
        ...missing
      })
    ).rejects.toThrow(`Microsoft Entra ID is not configured: set ${name}.`)
  })

  test('starts in production when the tenant ID, client ID and allowed client IDs are set', async () => {
    const config = await loadConfig({
      ENVIRONMENT: 'dev',
      NODE_ENV: 'production',
      ENTRA_TENANT_ID: TENANT_ID,
      ENTRA_CLIENT_ID: CLIENT_ID,
      ENTRA_ALLOWED_CLIENT_IDS: UI_CLIENT_ID
    })

    expect(config.get('entra')).toEqual({
      authorityUrl: 'https://login.microsoftonline.com',
      tenantId: TENANT_ID,
      clientId: CLIENT_ID,
      allowedClientIds: [UI_CLIENT_ID],
      apiScope: 'access_as_user'
    })
  })

  test('reads more than one allowed client ID, separated by commas', async () => {
    const config = await loadConfig({
      ENTRA_ALLOWED_CLIENT_IDS: ` ${UI_CLIENT_ID} ,${SECOND_UI_CLIENT_ID},`
    })

    expect(config.get('entra.allowedClientIds')).toEqual([
      UI_CLIENT_ID,
      SECOND_UI_CLIENT_ID
    ])
  })

  test('allows the Entra ID settings to be empty outside production', async () => {
    const config = await loadConfig({
      NODE_ENV: 'development',
      ENTRA_TENANT_ID: '',
      ENTRA_CLIENT_ID: '',
      ENTRA_ALLOWED_CLIENT_IDS: ''
    })

    expect(config.get('entra.tenantId')).toBe('')
    expect(config.get('entra.clientId')).toBe('')
    expect(config.get('entra.allowedClientIds')).toEqual([])
  })

  test('uses the API scope name from the environment', async () => {
    const config = await loadConfig({ ENTRA_API_SCOPE: 'catalogue.read' })

    expect(config.get('entra.apiScope')).toBe('catalogue.read')
  })

  test.each([
    [
      'ENTRA_TENANT_ID',
      'not-a-guid',
      'entra.tenantId: must be a GUID or empty'
    ],
    [
      'ENTRA_TENANT_ID',
      `${TENANT_ID}/../evil`,
      'entra.tenantId: must be a GUID or empty'
    ],
    [
      'ENTRA_CLIENT_ID',
      'not-a-guid',
      'entra.clientId: must be a GUID or empty'
    ],
    [
      'ENTRA_ALLOWED_CLIENT_IDS',
      `${UI_CLIENT_ID},not-a-guid`,
      'entra.allowedClientIds: must be a list of GUIDs separated by commas'
    ],
    ['ENTRA_API_SCOPE', '', 'entra.apiScope: must be a single scope name'],
    [
      'ENTRA_API_SCOPE',
      'access_as_user other_scope',
      'entra.apiScope: must be a single scope name'
    ]
  ])(
    'refuses to start when %s is set to %j',
    async (name, value, expectedError) => {
      await expect(loadConfig({ [name]: value })).rejects.toThrow(expectedError)
    }
  )
})

describe('#config start-up checks on the settings', () => {
  // Safe settings for a CDP environment
  const cdpEnv = {
    ENVIRONMENT: 'dev',
    NODE_ENV: 'production',
    ENTRA_TENANT_ID: TENANT_ID,
    ENTRA_CLIENT_ID: CLIENT_ID,
    ENTRA_ALLOWED_CLIENT_IDS: UI_CLIENT_ID
  }

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  test('refuses to start when ENVIRONMENT is not set', async () => {
    await expect(loadConfig({ ENVIRONMENT: undefined })).rejects.toThrow(
      'ENVIRONMENT is not set: set it to the CDP environment, or to local for local development'
    )
  })

  test('refuses to start when ENVIRONMENT is not a known environment', async () => {
    await expect(loadConfig({ ENVIRONMENT: 'staging' })).rejects.toThrow(
      'cdpEnvironment: must be one of the possible values'
    )
  })

  test('starts in a CDP environment with production mode, ECS logs, logging at info and auditing on', async () => {
    const config = await loadConfig(cdpEnv)

    expect(config.get('cdpEnvironment')).toBe('dev')
    expect(config.get('log')).toEqual(
      expect.objectContaining({ isEnabled: true, level: 'info', format: 'ecs' })
    )
    expect(config.get('audit.isEnabled')).toBe(true)
  })

  test.each([
    [
      'NODE_ENV is not production',
      { NODE_ENV: 'development', LOG_FORMAT: 'ecs' },
      'NODE_ENV must be production'
    ],
    [
      'LOG_FORMAT is not ecs',
      { LOG_FORMAT: 'pino-pretty' },
      'LOG_FORMAT must be ecs'
    ],
    [
      'logging is off',
      { LOG_ENABLED: 'false' },
      'LOG_ENABLED must not be false'
    ],
    [
      'LOG_LEVEL is silent',
      { LOG_LEVEL: 'silent' },
      'LOG_LEVEL must be warn, info, debug or trace'
    ],
    [
      'LOG_LEVEL is error, which drops security events',
      { LOG_LEVEL: 'error' },
      'LOG_LEVEL must be warn, info, debug or trace'
    ],
    [
      'LOG_LEVEL is fatal',
      { LOG_LEVEL: 'fatal' },
      'LOG_LEVEL must be warn, info, debug or trace'
    ],
    [
      'auditing is off',
      { CDP_AUDIT_ENABLED: 'false' },
      'CDP_AUDIT_ENABLED must not be false'
    ]
  ])(
    'refuses to start outside local when %s',
    async (_scenario, unsafe, problem) => {
      await expect(loadConfig({ ...cdpEnv, ...unsafe })).rejects.toThrow(
        `Unsafe settings for the dev environment: ${problem}`
      )
    }
  )

  test('lists every unsafe setting at once', async () => {
    await expect(
      loadConfig({
        ...cdpEnv,
        LOG_LEVEL: 'warn',
        LOG_ENABLED: 'false',
        CDP_AUDIT_ENABLED: 'false'
      })
    ).rejects.toThrow(
      'Unsafe settings for the dev environment: LOG_ENABLED must not be false; CDP_AUDIT_ENABLED must not be false'
    )
  })

  test('refuses to start as local in production mode, so a CDP environment can’t skip these checks', async () => {
    await expect(
      loadConfig({ ...cdpEnv, ENVIRONMENT: 'local' })
    ).rejects.toThrow(
      'Unsafe settings for the local environment: ENVIRONMENT must not be local when NODE_ENV is production'
    )
  })

  test('allows any logging and auditing settings locally', async () => {
    const config = await loadConfig({
      ENVIRONMENT: 'local',
      NODE_ENV: 'development',
      LOG_ENABLED: 'false',
      LOG_LEVEL: 'silent',
      LOG_FORMAT: 'pino-pretty',
      CDP_AUDIT_ENABLED: 'false'
    })

    expect(config.get('audit.isEnabled')).toBe(false)
  })

  test('has no environment variable for the log redaction list, so a setting can’t turn redaction off', async () => {
    const config = await loadConfig({})
    const redact = config.getSchema()._cvtProperties.log._cvtProperties.redact

    expect(redact.env).toBeUndefined()
    expect(redact.arg).toBeUndefined()
    expect(environmentVariablesIn(config.getSchema())).not.toContainEqual(
      expect.stringMatching(/REDACT/)
    )
  })
})

function environmentVariablesIn(schema) {
  return Object.values(schema._cvtProperties ?? {}).flatMap((property) =>
    property._cvtProperties
      ? environmentVariablesIn(property)
      : [property.env].filter(Boolean)
  )
}
