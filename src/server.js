import Hapi from '@hapi/hapi'
import Joi from 'joi'

import { secureContext } from '@defra/hapi-secure-context'

import { config } from '#/config.js'
import { entraAuth } from '#/plugins/auth.js'
import { jsonApi } from '#/plugins/json-api.js'
import { router } from '#/plugins/router.js'
import { requestLogger } from '#/plugins/request-logger.js'
import { mongoDb } from '#/plugins/mongodb.js'
import { failAction } from '#/common/helpers/fail-action.js'
import { pulse } from '#/plugins/pulse.js'
import { requestTracing } from '#/plugins/request-tracing.js'
import { metrics } from '@defra/cdp-metrics'

export async function createServer() {
  const server = Hapi.server({
    host: config.get('host'),
    port: config.get('port'),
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
      security: {
        hsts: {
          maxAge: 31536000,
          includeSubDomains: true,
          preload: false
        },
        xss: 'enabled',
        noSniff: true,
        xframe: true
      }
    },
    router: {
      stripTrailingSlash: true
    }
  })

  // Hapi Plugins:
  // requestLogger  - automatically logs incoming requests
  // requestTracing - trace header logging and propagation
  // secureContext  - loads CA certificates from environment config
  // pulse          - provides shutdown handlers
  // mongoDb        - sets up mongo connection pool and attaches to `server` and `request` objects
  // entraAuth      - validates Microsoft Entra ID access tokens; the default for every route
  // jsonApi        - JSON:API content negotiation, error responses and Cache-Control
  // router         - routes used in the app
  await server.register([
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
    jsonApi,
    router
  ])

  return server
}
