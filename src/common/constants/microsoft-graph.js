// Microsoft Graph's origin. It's a constant, never a setting, so a Graph
// token can only ever be sent here: every Graph address, including the next
// page's (`@odata.nextLink`), is checked against it before the token is
// sent, and the service refuses to start if MICROSOFT_GRAPH_BASE_URL doesn't
// start with it (threat model T40, P5)
export const MICROSOFT_GRAPH_ORIGIN = 'https://graph.microsoft.com'

// The one delegated permission the on-behalf-of exchange asks for, by name.
// Never `.default`, which would ask for every permission the App
// Registration has (BD8, threat model review L3)
export const MICROSOFT_GRAPH_SCOPE = `${MICROSOFT_GRAPH_ORIGIN}/User.ReadBasic.All`

/**
 * Whether an address is on Microsoft Graph, under the configured base
 * address, such as `https://graph.microsoft.com/v1.0`. A look-alike host
 * (`graph.microsoft.com.example.com`), a user name, another scheme or port,
 * or text that isn't an address is not.
 * @param {string} address
 * @param {string} baseUrl the base address, with no slash at the end
 * @returns {boolean}
 */
export function isMicrosoftGraphAddress(address, baseUrl) {
  if (typeof address !== 'string' || !URL.canParse(address)) {
    return false
  }

  const url = new URL(address)

  return (
    url.origin === MICROSOFT_GRAPH_ORIGIN &&
    url.username === '' &&
    url.password === '' &&
    address.startsWith(`${baseUrl}/`) &&
    url.href.startsWith(`${baseUrl}/`)
  )
}
