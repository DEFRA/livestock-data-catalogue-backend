import convict from 'convict'
import convictFormatWithValidator from 'convict-format-with-validator'

import { convictValidateMongoUri } from '#/common/helpers/convict/validate-mongo-uri.js'
import { convictValidatePositiveInteger } from '#/common/helpers/convict/positive-integer.js'
import { findUnsafeSettings } from '#/common/helpers/start-up-checks.js'
import {
  convictValidateGuidList,
  convictValidateOptionalGuid,
  convictValidateScopeName
} from '#/common/helpers/convict/entra-formats.js'
import {
  convictValidateAudience,
  convictValidateMicrosoftGraphUrl,
  convictValidatePeopleCacheSeconds
} from '#/common/helpers/convict/microsoft-graph.js'

convict.addFormat(convictValidateMongoUri)
convict.addFormat(convictValidateGuidList)
convict.addFormat(convictValidateOptionalGuid)
convict.addFormat(convictValidateScopeName)
convict.addFormat(convictValidatePositiveInteger)
convict.addFormat(convictValidateMicrosoftGraphUrl)
convict.addFormat(convictValidateAudience)
convict.addFormat(convictValidatePeopleCacheSeconds)
convict.addFormats(convictFormatWithValidator)

const isProduction = process.env.NODE_ENV === 'production'
const isTest = process.env.NODE_ENV === 'test'

export const config = convict({
  serviceVersion: {
    doc: 'The service version, this variable is injected into your docker container in CDP environments',
    format: String,
    nullable: true,
    default: null,
    env: 'SERVICE_VERSION'
  },
  host: {
    doc: 'The IP address to bind',
    format: 'ipaddress',
    default: '0.0.0.0',
    env: 'HOST'
  },
  port: {
    doc: 'The port to bind',
    format: 'port',
    default: 3001,
    env: 'PORT'
  },
  serviceName: {
    doc: 'Api Service Name',
    format: String,
    default: 'livestock-data-catalogue-backend'
  },
  cdpEnvironment: {
    doc: 'The CDP environment the app is running in, or "local" for local development. It has no default, so the start-up checks can never pass by accident',
    format: [
      'local',
      'infra-dev',
      'management',
      'dev',
      'test',
      'perf-test',
      'ext-test',
      'prod'
    ],
    default: null,
    env: 'ENVIRONMENT'
  },
  audit: {
    isEnabled: {
      doc: 'Whether @defra/cdp-auditing sends audit events. The library reads this variable itself; it is here so the service can refuse to start with auditing off outside local development',
      format: Boolean,
      default: true,
      env: 'CDP_AUDIT_ENABLED'
    }
  },
  log: {
    isEnabled: {
      doc: 'Is logging enabled',
      format: Boolean,
      default: !isTest,
      env: 'LOG_ENABLED'
    },
    level: {
      doc: 'Logging level',
      format: ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'],
      default: 'info',
      env: 'LOG_LEVEL'
    },
    format: {
      doc: 'Format to output logs in',
      format: ['ecs', 'pino-pretty'],
      default: isProduction ? 'ecs' : 'pino-pretty',
      env: 'LOG_FORMAT'
    },
    // Deliberately no environment variable: a setting could switch redaction
    // off (threat model A11). A test fails if one is added.
    redact: {
      doc: 'Log paths to redact',
      format: Array,
      default: isProduction
        ? ['req.headers.authorization', 'req.headers.cookie', 'res.headers']
        : ['req', 'res', 'responseTime']
    }
  },
  mongo: {
    mongoUrl: {
      doc: "URI for mongodb. The default connects to compose.yml's replica set from the host",
      format: String,
      default: 'mongodb://127.0.0.1:27017/?directConnection=true',
      env: 'MONGO_URI'
    },
    databaseName: {
      doc: 'database for mongodb',
      format: String,
      default: 'livestock-data-catalogue-backend',
      env: 'MONGO_DATABASE'
    },
    queryTimeoutMilliseconds: {
      doc: 'The longest a MongoDB query may run, and a transaction commit may wait, in milliseconds (`maxTimeMS` and `maxCommitTimeMS`), so a slow query fails rather than ties up the service',
      format: convictValidatePositiveInteger.name,
      default: 5000,
      env: 'MONGO_QUERY_TIMEOUT_MILLISECONDS'
    },
    mongoOptions: {
      retryWrites: {
        doc: 'Enable Mongo write retries, overrides mongo URI when set.',
        format: Boolean,
        default: null,
        nullable: true,
        env: 'MONGO_RETRY_WRITES'
      },
      readPreference: {
        doc: 'Mongo read preference, overrides mongo URI when set.',
        format: [
          'primary',
          'primaryPreferred',
          'secondary',
          'secondaryPreferred',
          'nearest'
        ],
        default: null,
        nullable: true,
        env: 'MONGO_READ_PREFERENCE'
      }
    }
  },
  httpProxy: {
    doc: 'HTTP Proxy URL',
    format: String,
    nullable: true,
    default: null,
    env: 'HTTP_PROXY'
  },
  tracing: {
    header: {
      doc: 'CDP tracing header name',
      format: String,
      default: 'x-cdp-request-id',
      env: 'TRACING_HEADER'
    }
  },
  rateLimit: {
    searchesPerMinute: {
      doc: 'How many searches, and separately how many people searches, each user can make in a minute on each instance',
      format: convictValidatePositiveInteger.name,
      default: 60,
      env: 'RATE_LIMIT_SEARCHES_PER_MINUTE'
    },
    changesPerMinute: {
      doc: 'How many changes each user can make in a minute on each instance',
      format: convictValidatePositiveInteger.name,
      default: 30,
      env: 'RATE_LIMIT_CHANGES_PER_MINUTE'
    },
    keywordsPerMinute: {
      doc: 'How many keywords each user can find or add in a minute on each instance. One keywords save can add up to 30, so this is higher than the changes limit',
      format: convictValidatePositiveInteger.name,
      default: 120,
      env: 'RATE_LIMIT_KEYWORDS_PER_MINUTE'
    }
  },
  entra: {
    authorityUrl: {
      doc: 'Microsoft Entra ID sign-in authority (public cloud). The token issuer and signing keys URL are built from it and the tenant ID',
      format: 'url',
      default: 'https://login.microsoftonline.com'
    },
    tenantId: {
      doc: 'Microsoft Entra ID tenant (directory) ID that issues access tokens. Required in production',
      format: 'optional-guid',
      default: '',
      env: 'ENTRA_TENANT_ID'
    },
    clientId: {
      doc: "Application (client) ID of the API's App Registration: every access token's audience. Required in production",
      format: 'optional-guid',
      default: '',
      env: 'ENTRA_CLIENT_ID'
    },
    allowedClientIds: {
      doc: "Application (client) IDs of the apps allowed to call the API, separated by commas: the UI's App Registration. Each token's `azp` claim must be one of them. Required in production",
      format: 'guid-list',
      default: [],
      env: 'ENTRA_ALLOWED_CLIENT_IDS'
    },
    apiScope: {
      doc: 'Delegated scope the access token must grant (the `scp` claim)',
      format: 'scope-name',
      default: 'access_as_user',
      env: 'ENTRA_API_SCOPE'
    }
  },
  microsoftGraph: {
    baseUrl: {
      doc: "Microsoft Graph's base address. It must start with https://graph.microsoft.com/, or the service refuses to start, so a Graph token can never be sent anywhere else",
      format: convictValidateMicrosoftGraphUrl.name,
      default: 'https://graph.microsoft.com/v1.0',
      env: 'MICROSOFT_GRAPH_BASE_URL'
    },
    timeoutMilliseconds: {
      doc: 'The longest each Microsoft Graph call may take, in milliseconds',
      format: convictValidatePositiveInteger.name,
      default: 5000,
      env: 'MICROSOFT_GRAPH_TIMEOUT_MILLISECONDS'
    },
    tokenTimeoutMilliseconds: {
      doc: "The longest the on-behalf-of exchange with Microsoft Entra ID's token endpoint, and each call to AWS STS for the web identity token, may take, in milliseconds",
      format: convictValidatePositiveInteger.name,
      default: 5000,
      env: 'ENTRA_TOKEN_TIMEOUT_MILLISECONDS'
    },
    federatedCredentialAudience: {
      doc: "The audience of the AWS web identity token, as the backend's federated credential on the API's App Registration has it",
      format: convictValidateAudience.name,
      default: 'api://AzureADTokenExchange',
      env: 'ENTRA_FEDERATED_CREDENTIAL_AUDIENCE'
    },
    peopleCacheSeconds: {
      doc: "How long people's names and email addresses from Microsoft Entra ID stay in memory, in seconds: at most 600",
      format: convictValidatePeopleCacheSeconds.name,
      default: 600,
      env: 'PEOPLE_CACHE_SECONDS'
    }
  }
})

assertEnvironmentIsSet()

config.validate({ allowed: 'strict' })

if (isProduction) {
  assertEntraIdConfigured()
}

assertSafeSettings()

// Every check that depends on the environment would pass by accident if it
// defaulted to "local", so the service refuses to start without it (BD18)
function assertEnvironmentIsSet() {
  if (config.get('cdpEnvironment') === null) {
    throw new Error(
      'ENVIRONMENT is not set: set it to the CDP environment, or to local for local development'
    )
  }
}

function assertSafeSettings() {
  const problems = findUnsafeSettings({
    environment: config.get('cdpEnvironment'),
    nodeEnv: process.env.NODE_ENV,
    log: config.get('log'),
    auditEnabled: config.get('audit.isEnabled')
  })

  if (problems.length > 0) {
    throw new Error(
      `Unsafe settings for the ${config.get('cdpEnvironment')} environment: ${problems.join('; ')}`
    )
  }
}

// Without these, every protected route returns 401. That is safe, but in
// production it means a broken service, so refuse to start instead.
function assertEntraIdConfigured() {
  const missingVariables = [
    ['ENTRA_TENANT_ID', config.get('entra.tenantId')],
    ['ENTRA_CLIENT_ID', config.get('entra.clientId')],
    ['ENTRA_ALLOWED_CLIENT_IDS', config.get('entra.allowedClientIds')]
  ]
    .filter(([, value]) => value.length === 0)
    .map(([name]) => name)

  if (missingVariables.length > 0) {
    throw new Error(
      `Microsoft Entra ID is not configured: set ${missingVariables.join(', ')}. They are required when NODE_ENV is production`
    )
  }
}
