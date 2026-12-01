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
