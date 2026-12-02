import Hapi from '@hapi/hapi'
import Joi from 'joi'

import { secureContext } from '@defra/hapi-secure-context'

import { config } from '#/config.js'
import { auditing } from '#/plugins/audit.js'
import { entraAuth } from '#/plugins/auth.js'
import { jsonApi } from '#/plugins/json-api.js'
import { rateLimiter } from '#/plugins/rate-limit.js'
import { JSON_API_MEDIA_TYPE } from '#/json-api/media-type.js'
import { securityHeaders } from '#/plugins/security-headers.js'
import { router } from '#/plugins/router.js'
import { requestLogger } from '#/plugins/request-logger.js'
import { mongoDb } from '#/plugins/mongodb.js'
import { peopleDirectory } from '#/plugins/people-directory.js'
import { failAction } from '#/common/helpers/fail-action.js'
import { MAX_PAYLOAD_BYTES } from '#/common/constants/limits.js'
import { assertEveryRouteIsProtected } from '#/common/helpers/start-up-checks.js'
import { pulse } from '#/plugins/pulse.js'
import { requestTracing } from '#/plugins/request-tracing.js'
import { metrics } from '@defra/cdp-metrics'

export async function createServer() {
  const server = Hapi.server({
    host: config.get('host'),
    port: config.get('port'),
    // Hapi's debug output is plain text on stderr, outside the ECS logs, and
    // can hold an error's message. Unexpected errors are logged as ECS JSON
    // by the json-api plugin instead (threat model T35, T46).
    debug: false,
    routes: {
      validate: {
        options: {
          abortEarly: false
        },
        // No query parameters unless a route lists them: anything else gets
        // 400 INVALID_QUERY_PARAMETER, as JSON:API requires. Hapi's default
        // flat query parser is kept (never `qs` or a custom `query.parser`),
        // so `filter[a][b]=x` is one parameter with a text value, never an
        // object (threat model T33).
        query: Joi.object({}),
        failAction
      },
      payload: {
        maxBytes: MAX_PAYLOAD_BYTES,
        // The json-api plugin refuses any other Content-Type first. This
        // stops Hapi parsing anything else if that check were ever bypassed.
        allow: [JSON_API_MEDIA_TYPE],
        defaultContentType: JSON_API_MEDIA_TYPE
      },
      security: {
        hsts: {
          maxAge: 31536000,
          includeSubDomains: true,
          preload: false
        },
        // Sends `X-XSS-Protection: 0`: OWASP advises turning the browser's
        // XSS auditor off, as it can itself be abused
        xss: 'disabled',
        noSniff: true,
        xframe: true
      }
    },
    router: {
      stripTrailingSlash: true
    }
  })

  // Hapi Plugins:
  // auditing       - audit events for the SOC, on the logs' destination
  // requestLogger  - automatically logs incoming requests
  // requestTracing - trace header logging and propagation
  // secureContext  - loads CA certificates from environment config
  // pulse          - provides shutdown handlers
  // mongoDb        - sets up mongo connection pool and attaches to `server` and `request` objects
  // entraAuth      - validates Microsoft Entra ID access tokens; the default for every route
  // peopleDirectory - people's names from Microsoft Entra ID, through Microsoft Graph
  // rateLimiter    - per-user rate limits on the routes that name one
  // securityHeaders - Content-Security-Policy on every response
  // jsonApi        - JSON:API content negotiation, error responses and Cache-Control
  // router         - routes used in the app
  await server.register([
    {
      plugin: auditing,
      options: config.get('audit')
    },
    requestLogger,
    requestTracing,
    metrics,
    secureContext,
    pulse,
    {
      plugin: mongoDb,
      options: config.get('mongo')
    },
    {
      plugin: entraAuth,
      options: config.get('entra')
    },
    {
      plugin: peopleDirectory,
      options: {
        entra: config.get('entra'),
        microsoftGraph: config.get('microsoftGraph')
      }
    },
    {
      plugin: rateLimiter,
      options: config.get('rateLimit')
    },
    securityHeaders,
    jsonApi,
    router
  ])

  // Every route, including any a plugin adds, is in place before start-up
  server.ext('onPreStart', () => assertEveryRouteIsProtected(server))

  return server
}
