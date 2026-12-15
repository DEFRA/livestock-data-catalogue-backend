export const MICROSOFT_GRAPH_ORIGIN = 'https://graph.microsoft.com'

export const MICROSOFT_GRAPH_SCOPE = `${MICROSOFT_GRAPH_ORIGIN}/User.ReadBasic.All`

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
