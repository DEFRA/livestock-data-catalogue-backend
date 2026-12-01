import { createRemoteJWKSet, jwtVerify } from 'jose'

import { roles } from '#/common/constants/roles.js'

// Entra signs access tokens with RS256. Allowing only that algorithm stops
// algorithm-confusion attacks, such as HS256 or unsigned (`none`) tokens.
const ALLOWED_ALGORITHMS = ['RS256']
const CLOCK_TOLERANCE_SECONDS = 15
const SIGNING_KEYS_TIMEOUT_MS = 5000
const KNOWN_ROLES = new Set(Object.values(roles))
// Entra ID's object IDs are GUIDs. The service identifies users, and logs
// security events, by this ID, so nothing else is accepted.
const OBJECT_ID_PATTERN =
  /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i

export class AccessTokenRejected extends Error {
  constructor(code) {
    super('Access token rejected')
    this.name = 'AccessTokenRejected'
    this.code = code
  }
}

/**
 * Builds a function that verifies a Microsoft Entra ID v2.0 access token and
 * returns Hapi credentials. It throws if the token is not acceptable.
 * @param {{ authorityUrl: string, tenantId: string, clientId: string, allowedClientIds: string[], apiScope: string }} settings
 * @returns {(token: string) => Promise<{ user: { id: string }, scope: string[] }>}
 */
export function createEntraAccessTokenVerifier({
  authorityUrl,
  tenantId,
  clientId,
  allowedClientIds,
  apiScope
}) {
  const tenantAuthority = `${authorityUrl}/${tenantId}`
  // jose caches the keys and refetches them when Entra rotates its signing key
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

    // App-only tokens have no `scp` claim, so they are refused here
    if (!grantsScope(payload.scp, apiScope)) {
      throw new AccessTokenRejected('ERR_SCOPE_NOT_GRANTED')
    }

    // The audience only says the token is for this API. `azp` says which app
    // asked for it: only the UI may call the API (BD5, threat model T21).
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

// Only the user's Entra Object ID and roles: never their name or email
// address, so personal details can't reach a log or a response through the
// credentials (threat model T35). Names come from Microsoft Graph when needed.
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
