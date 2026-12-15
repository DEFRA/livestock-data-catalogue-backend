import { SignJWT, exportJWK, generateKeyPair } from 'jose'

export const TENANT_ID = '11111111-2222-4333-8444-555555555555'
export const API_CLIENT_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
export const UI_CLIENT_ID = 'cccccccc-dddd-4eee-8fff-000000000000'
export const ISSUER = `https://login.microsoftonline.com/${TENANT_ID}/v2.0`
export const JWKS_URI = `https://login.microsoftonline.com/${TENANT_ID}/discovery/v2.0/keys`
export const KEY_ID = 'test-signing-key'

export const testUser = Object.freeze({
  oid: '00000000-0000-4000-8000-000000000001',
  name: 'Test User',
  preferred_username: 'test.user@example.com'
})

export const entraEnv = Object.freeze({
  ENTRA_TENANT_ID: TENANT_ID,
  ENTRA_CLIENT_ID: API_CLIENT_ID,
  ENTRA_ALLOWED_CLIENT_IDS: UI_CLIENT_ID
})

const FIVE_MINUTES_IN_SECONDS = 5 * 60

let signingKeys

export async function testSigningKeys() {
  if (!signingKeys) {
    const keyPair = await generateKeyPair('RS256', { extractable: true })
    signingKeys = {
      privateKey: keyPair.privateKey,
      publicJwk: { ...(await exportJWK(keyPair.publicKey)), kid: KEY_ID }
    }
  }
  return signingKeys
}

export function nowInSeconds() {
  return Math.floor(Date.now() / 1000)
}

export async function signAccessToken({
  claims = {},
  key,
  issuer = ISSUER,
  audience = API_CLIENT_ID,
  expiresAt = nowInSeconds() + FIVE_MINUTES_IN_SECONDS,
  notBefore,
  algorithm = 'RS256'
} = {}) {
  const token = new SignJWT({
    ...testUser,
    azp: UI_CLIENT_ID,
    scp: 'access_as_user',
    roles: [],
    ...claims
  })
    .setProtectedHeader({ alg: algorithm, kid: KEY_ID, typ: 'JWT' })
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(expiresAt)

  if (notBefore) {
    token.setNotBefore(notBefore)
  }

  return token.sign(key ?? (await testSigningKeys()).privateKey)
}

export async function serveSigningKeys() {
  const { publicJwk } = await testSigningKeys()

  globalThis.fetchMock.mockResponse((request) =>
    request.url === JWKS_URI
      ? {
          body: JSON.stringify({ keys: [publicJwk] }),
          headers: { 'content-type': 'application/json' }
        }
      : { status: 404, body: '' }
  )
}

export async function bearerHeaders(roles) {
  const token = await signAccessToken({ claims: { roles } })
  return { authorization: `Bearer ${token}` }
}
