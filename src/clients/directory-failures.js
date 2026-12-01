// Why Microsoft Entra ID couldn't be used. Each is logged as the reason
// code, never with a message, an address or a token (threat model T35)
export const directoryFailures = Object.freeze({
  notConfigured: 'ERR_DIRECTORY_NOT_CONFIGURED',
  clientAssertionUnavailable: 'ERR_CLIENT_ASSERTION_UNAVAILABLE',
  tokenExchangeTimedOut: 'ERR_TOKEN_EXCHANGE_TIMEOUT',
  tokenExchangeUnreachable: 'ERR_TOKEN_EXCHANGE_UNREACHABLE',
  tokenExchangeRefused: 'ERR_TOKEN_EXCHANGE_REFUSED',
  tokenResponseInvalid: 'ERR_TOKEN_RESPONSE_INVALID',
  graphAddressRefused: 'ERR_GRAPH_ADDRESS_REFUSED',
  graphThrottled: 'ERR_GRAPH_THROTTLED',
  graphTimedOut: 'ERR_GRAPH_TIMEOUT',
  graphUnreachable: 'ERR_GRAPH_UNREACHABLE',
  graphRefused: 'ERR_GRAPH_REFUSED',
  graphResponseInvalid: 'ERR_GRAPH_RESPONSE_INVALID'
})

// Entra ID's OAuth error codes, such as `invalid_grant`, are short and
// lower case. Anything else in a response is never logged
const ENTRA_ERROR_PATTERN = /^[a-z_]{1,64}$/
// A network error's code, such as `ECONNREFUSED` or `UND_ERR_SOCKET`
const NETWORK_ERROR_PATTERN = /^[A-Z_]{1,64}$/

/**
 * The error when Microsoft Entra ID or Microsoft Graph can't be used: it's
 * not set up, can't be reached, is too slow, throttles the service or
 * refuses it. Routes that need it answer 503 DIRECTORY_UNAVAILABLE, and
 * routes that only show people show them without names (API, section 7).
 */
export class DirectoryUnavailableError extends Error {
  /**
   * @param {string} reason one of `directoryFailures`
   * @param {{ status?: number, entraError?: unknown, cause?: unknown }} [details]
   */
  constructor(reason, { status, entraError, cause } = {}) {
    super('Microsoft Entra ID could not be used', { cause })
    this.name = 'DirectoryUnavailableError'
    this.code = reason
    this.status = status
    this.entraError =
      typeof entraError === 'string' && ENTRA_ERROR_PATTERN.test(entraError)
        ? entraError
        : undefined
  }
}

function networkErrorCode(error) {
  const code = error.cause?.code ?? error.cause?.cause?.code
  return typeof code === 'string' && NETWORK_ERROR_PATTERN.test(code)
    ? code
    : undefined
}

/**
 * What a log line can say about the failure: its reason code, the HTTP
 * status, and Entra ID's error code or a network error's code, such as
 * `ECONNREFUSED`. Never a message, an address, a token or anything about a
 * person.
 * @param {DirectoryUnavailableError} error
 * @returns {object}
 */
export function describeDirectoryFailure(error) {
  const description = { event: { reason: error.code } }
  const code = error.entraError ?? networkErrorCode(error)

  if (error.status !== undefined) {
    description.http = { response: { status_code: error.status } }
  }

  if (code) {
    description.error = { code }
  }

  return description
}
