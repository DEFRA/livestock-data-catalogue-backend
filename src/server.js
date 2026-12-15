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
    debug: false,
    routes: {
      validate: {
        options: {
          abortEarly: false
        },
        query: Joi.object({}),
        failAction
      },
      payload: {
        maxBytes: MAX_PAYLOAD_BYTES,
        allow: [JSON_API_MEDIA_TYPE],
        defaultContentType: JSON_API_MEDIA_TYPE
      },
      security: {
        hsts: {
          maxAge: 31536000,
          includeSubDomains: true,
          preload: false
        },
        xss: 'disabled',
        noSniff: true,
        xframe: true
      }
    },
    router: {
      stripTrailingSlash: true
    }
  })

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

  server.ext('onPreStart', () => assertEveryRouteIsProtected(server))

  return server
}
