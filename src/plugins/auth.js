import Boom from '@hapi/boom'
import { ENTRA_STRATEGY } from '#/common/constants/auth.js'
import { errors as joseErrors } from 'jose'

import {
  AccessTokenRejected,
  createEntraAccessTokenVerifier
} from '#/common/helpers/auth/entra-access-token.js'
import { auditSecurityEvent } from '#/common/helpers/logging/audit-events.js'

// RFC 6750 bearer token characters. The two quantified parts cannot overlap,
// so the pattern cannot backtrack catastrophically.
// The Bearer scheme followed by something: a bare "Bearer" sends no token
const BEARER_SCHEME_PATTERN = /^Bearer\s+\S/i
const BEARER_TOKEN_PATTERN = /^Bearer ([\w\-.~+/]+=*)$/i
const INVALID_TOKEN = 'invalid_token'
const TOKEN_REJECTED = 'Access token rejected'

// These mean Entra's signing keys could not be fetched, not that the token is bad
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

      server.auth.scheme('entra-access-token', () => ({
        authenticate: async (request, h) => {
          const authorizationHeader = request.headers.authorization

          if (!usesBearerScheme(authorizationHeader)) {
            logRejection(
              request,
              new AccessTokenRejected('ERR_BEARER_TOKEN_MISSING')
            )
            // No message: Hapi treats this as "no credentials"
            throw Boom.unauthorized(null, 'Bearer')
          }

          try {
            const token = readBearerToken(authorizationHeader)
            const credentials = await verifyAccessToken(token)
            // The on-behalf-of exchange for Microsoft Graph needs the
            // validated token itself (BD8). It's never logged or returned
            return h.authenticated({
              credentials,
              artifacts: { accessToken: token }
            })
          } catch (error) {
            logRejection(request, error)
            // A token was sent but is not acceptable. Reporting it as invalid,
            // not missing, stops an `optional` auth route treating it as an
            // anonymous request. The RFC 6750 code never reveals the reason.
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

function logRejection(request, error) {
  const reason = describeReason(error)
  const event = { category: ['authentication'], outcome: 'failure', reason }

  // A refused token is a security event, so it also goes to the audit
  // stream for the SOC, with its reason code only (threat model SQ19)
  if (isTokenProblem(error)) {
    request.logger.warn({ event }, TOKEN_REJECTED)
    auditSecurityEvent(request, {
      category: ['authentication'],
      reason,
      message: TOKEN_REJECTED
    })
    return
  }

  // The signing keys couldn't be fetched, so every token is refused (fail
  // closed, threat model SQ20). Only error codes are logged, never the
  // library's message (T35). A network error's code, such as ECONNREFUSED,
  // helps diagnose the proxy.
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

// Log only the error code and claim name. jose errors also carry the token's
// claims, which hold personal data (name, email, object ID), and messages.
function describeReason(error) {
  if (!error.code) {
    return error.name
  }
  return error.claim ? `${error.code}: ${error.claim}` : error.code
}
