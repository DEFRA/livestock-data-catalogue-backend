import {
  MICROSOFT_GRAPH_ORIGIN,
  MICROSOFT_GRAPH_SCOPE,
  isMicrosoftGraphAddress
} from '#/common/constants/microsoft-graph.js'

const BASE_URL = 'https://graph.microsoft.com/v1.0'

describe('#Microsoft Graph constants', () => {
  test('asks for the named User.ReadBasic.All permission, never .default', () => {
    expect(MICROSOFT_GRAPH_ORIGIN).toBe('https://graph.microsoft.com')
    expect(MICROSOFT_GRAPH_SCOPE).toBe(
      'https://graph.microsoft.com/User.ReadBasic.All'
    )
    expect(MICROSOFT_GRAPH_SCOPE).not.toContain('.default')
  })
})

describe('#isMicrosoftGraphAddress', () => {
  test.each([
    `${BASE_URL}/users`,
    `${BASE_URL}/users/00000000-0000-4000-8000-000000000001?$select=id`,
    `${BASE_URL}/users?$search=%22displayName%3Aex%22&$skiptoken=X1`
  ])('accepts %s', (address) => {
    expect(isMicrosoftGraphAddress(address, BASE_URL)).toBe(true)
  })

  test.each([
    ['another host', 'https://graph.example.com/v1.0/users'],
    ['a look-alike host', 'https://graph.microsoft.com.example.com/v1.0/users'],
    [
      'a user name before the host',
      'https://graph.microsoft.com@example.com/v1.0/users'
    ],
    ['a user name on Graph', 'https://someone@graph.microsoft.com/v1.0/users'],
    ['plain HTTP', 'http://graph.microsoft.com/v1.0/users'],
    ['another port', 'https://graph.microsoft.com:8443/v1.0/users'],
    ['another version', 'https://graph.microsoft.com/beta/users'],
    ['a path that only starts like the version', `${BASE_URL}0/users`],
    [
      'a path that leaves the version once resolved',
      `${BASE_URL}/../beta/users`
    ],
    ['the base address alone', BASE_URL],
    ['a relative address', '/v1.0/users'],
    ['text that is not an address', 'not an address'],
    ['nothing', undefined]
  ])('refuses %s', (_scenario, address) => {
    expect(isMicrosoftGraphAddress(address, BASE_URL)).toBe(false)
  })
})
