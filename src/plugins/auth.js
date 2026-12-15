import Boom from '@hapi/boom'
import { ENTRA_STRATEGY } from '#/common/constants/auth.js'
import { errors as joseErrors } from 'jose'

import {
  AccessTokenRejected,
  createEntraAccessTokenVerifier
} from '#/common/helpers/auth/entra-access-token.js'
import { createFixedWindowCounter } from '#/common/helpers/fixed-window-counter.js'
import { auditSecurityEvent } from '#/common/helpers/logging/audit-events.js'

const BEARER_SCHEME_PATTERN = /^Bearer\s+\S/i
const BEARER_TOKEN_PATTERN = /^Bearer ([\w\-.~+/]+=*)$/i
const INVALID_TOKEN = 'invalid_token'
const TOKEN_REJECTED = 'Access token rejected'

const MAX_AUDITED_REFUSALS_PER_MINUTE = 100
const ONE_MINUTE_IN_MILLISECONDS = 60_000
const MAX_COUNTED_REASONS = 100

const SIGNING_KEYS_UNAVAILABLE_CODES = new Set([
  'ERR_JOSE_GENERIC',
  'ERR_JWKS_TIMEOUT',
  'ERR_JWKS_INVALID'
])

export const entraAuth = {
  plugin: {
    name: 'entra-auth',
    register: (server, options) => {
      const configured =
        options.tenantId !== '' &&
        options.clientId !== '' &&
        options.allowedClientIds.length > 0
      const verifyAccessToken = configured
        ? createEntraAccessTokenVerifier(options)
        : rejectEveryToken

      if (!configured) {
        server.ext('onPreStart', () => {
          server.logger.warn(
            'Microsoft Entra ID is not configured (ENTRA_TENANT_ID, ENTRA_CLIENT_ID, ENTRA_ALLOWED_CLIENT_IDS): every protected route will return 401'
          )
        })
      }

      const auditedRefusals = createFixedWindowCounter({
        windowMilliseconds: ONE_MINUTE_IN_MILLISECONDS,
        maxKeys: MAX_COUNTED_REASONS,
        now: () => Date.now()
      })
      const logRejection = (request, error) =>
        logRejectionOf(request, error, auditedRefusals)

      server.auth.scheme('entra-access-token', () => ({
        authenticate: async (request, h) => {
          const authorizationHeader = request.headers.authorization

          if (!usesBearerScheme(authorizationHeader)) {
            logRejection(
              request,
              new AccessTokenRejected('ERR_BEARER_TOKEN_MISSING')
            )
            throw Boom.unauthorized(null, 'Bearer')
          }

          try {
            const token = readBearerToken(authorizationHeader)
            const credentials = await verifyAccessToken(token)
            return h.authenticated({
              credentials,
              artifacts: { accessToken: token }
            })
          } catch (error) {
            logRejection(request, error)
            throw Boom.unauthorized(INVALID_TOKEN, 'Bearer')
          }
        }
      }))
      server.auth.strategy(ENTRA_STRATEGY, 'entra-access-token')
      server.auth.default(ENTRA_STRATEGY)
    }
  }
}

function rejectEveryToken() {
  throw new AccessTokenRejected('ERR_AUTH_NOT_CONFIGURED')
}

function usesBearerScheme(authorizationHeader) {
  return (
    typeof authorizationHeader === 'string' &&
    BEARER_SCHEME_PATTERN.test(authorizationHeader)
  )
}

function readBearerToken(authorizationHeader) {
  const match = BEARER_TOKEN_PATTERN.exec(authorizationHeader)

  if (!match) {
    throw new AccessTokenRejected('ERR_BEARER_TOKEN_MALFORMED')
  }

  return match[1]
}

function logRejectionOf(request, error, auditedRefusals) {
  const reason = describeReason(error)
  const event = { category: ['authentication'], outcome: 'failure', reason }

  if (isTokenProblem(error)) {
    request.logger.warn({ event }, TOKEN_REJECTED)
    if (auditedRefusals.hit(reason, MAX_AUDITED_REFUSALS_PER_MINUTE).allowed) {
      auditSecurityEvent(request, {
        category: ['authentication'],
        reason,
        message: TOKEN_REJECTED
      })
    }
    return
  }

  const details = { event }
  if (error.cause?.code) {
    details.error = { code: String(error.cause.code) }
  }
  request.logger.error(details, 'Access token could not be verified')
}

function isTokenProblem(error) {
  return (
    (error instanceof AccessTokenRejected ||
      error instanceof joseErrors.JOSEError) &&
    !SIGNING_KEYS_UNAVAILABLE_CODES.has(error.code)
  )
}

function describeReason(error) {
  if (!error.code) {
    return error.name
  }
  return error.claim ? `${error.code}: ${error.claim}` : error.code
}
