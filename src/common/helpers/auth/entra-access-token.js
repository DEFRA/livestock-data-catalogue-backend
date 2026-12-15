import { createRemoteJWKSet, jwtVerify } from 'jose'

import { roles } from '#/common/constants/roles.js'

const ALLOWED_ALGORITHMS = ['RS256']
const CLOCK_TOLERANCE_SECONDS = 15
const SIGNING_KEYS_TIMEOUT_MS = 5000
const KNOWN_ROLES = new Set(Object.values(roles))
const OBJECT_ID_PATTERN =
  /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i

export class AccessTokenRejected extends Error {
  constructor(code) {
    super('Access token rejected')
    this.name = 'AccessTokenRejected'
    this.code = code
  }
}

export function createEntraAccessTokenVerifier({
  authorityUrl,
  tenantId,
  clientId,
  allowedClientIds,
  apiScope
}) {
  const tenantAuthority = `${authorityUrl}/${tenantId}`
  const signingKeys = createRemoteJWKSet(
    new URL(`${tenantAuthority}/discovery/v2.0/keys`),
    { timeoutDuration: SIGNING_KEYS_TIMEOUT_MS }
  )
  const verifyOptions = {
    algorithms: ALLOWED_ALGORITHMS,
    issuer: `${tenantAuthority}/v2.0`,
    audience: [clientId, `api://${clientId}`],
    requiredClaims: ['exp', 'oid'],
    clockTolerance: CLOCK_TOLERANCE_SECONDS
  }
  const allowedClients = new Set(allowedClientIds.map(toLowerCase))

  return async function verifyEntraAccessToken(token) {
    const { payload } = await jwtVerify(token, signingKeys, verifyOptions)

    if (!grantsScope(payload.scp, apiScope)) {
      throw new AccessTokenRejected('ERR_SCOPE_NOT_GRANTED')
    }

    if (!allowedClients.has(toLowerCase(payload.azp))) {
      throw new AccessTokenRejected('ERR_CLIENT_NOT_ALLOWED')
    }

    if (!isObjectId(payload.oid)) {
      throw new AccessTokenRejected('ERR_OBJECT_ID_INVALID')
    }

    return toCredentials(payload)
  }
}

function toLowerCase(value) {
  return typeof value === 'string' ? value.toLowerCase() : value
}

function isObjectId(value) {
  return typeof value === 'string' && OBJECT_ID_PATTERN.test(value)
}

function grantsScope(scopeClaim, requiredScope) {
  return (
    typeof scopeClaim === 'string' &&
    scopeClaim.split(' ').includes(requiredScope)
  )
}

function toCredentials(payload) {
  return {
    user: { id: payload.oid.toLowerCase() },
    scope: knownRoles(payload.roles)
  }
}

function knownRoles(rolesClaim) {
  return Array.isArray(rolesClaim)
    ? rolesClaim.filter((role) => KNOWN_ROLES.has(role))
    : []
}
