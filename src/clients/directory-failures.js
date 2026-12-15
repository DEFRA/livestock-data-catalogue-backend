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

const ENTRA_ERROR_PATTERN = /^[a-z_]{1,64}$/
const NETWORK_ERROR_PATTERN = /^[A-Z_]{1,64}$/

export class DirectoryUnavailableError extends Error {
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
