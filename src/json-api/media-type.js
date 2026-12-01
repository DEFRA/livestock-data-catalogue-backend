// JSON:API 1.1 content negotiation: https://jsonapi.org/format/#content-negotiation
export const JSON_API_MEDIA_TYPE = 'application/vnd.api+json'

// JSON:API allows only `ext` and `profile` as media type parameters. The
// service supports no extensions, so a media type with `ext` is refused too.
const SUPPORTED_PARAMETERS = new Set(['profile'])
const WILDCARD_MEDIA_RANGES = new Set(['*/*', 'application/*'])

/**
 * Whether a request body's Content-Type is JSON:API's media type with no
 * parameter other than `profile`.
 * @param {string | undefined} contentTypeHeader
 * @returns {boolean}
 */
export function isJsonApiContentType(contentTypeHeader) {
  if (typeof contentTypeHeader !== 'string') {
    return false
  }

  const { mediaType, parameterNames } = parseMediaType(contentTypeHeader)
  return mediaType === JSON_API_MEDIA_TYPE && onlySupported(parameterNames)
}

/**
 * Whether an Accept header lets the service answer with JSON:API's media type
 * and no media type parameters. A missing or empty header accepts anything.
 * @param {string | undefined} acceptHeader
 * @returns {boolean}
 */
export function acceptsJsonApi(acceptHeader) {
  if (typeof acceptHeader !== 'string' || acceptHeader.trim() === '') {
    return true
  }

  const mediaRanges = acceptHeader.split(',').map(parseMediaType)

  // The most specific range applies (RFC 9110, section 12.5.1), so a
  // wildcard can't override JSON:API refused with a weight of 0
  if (mediaRanges.some(refusesJsonApi)) {
    return false
  }

  return mediaRanges.some(isAcceptableMediaRange)
}

function refusesJsonApi({ mediaType, parameterNames, quality }) {
  return (
    mediaType === JSON_API_MEDIA_TYPE &&
    onlySupported(parameterNames) &&
    quality === 0
  )
}

// A weight that isn't a number above 0, such as `q=0` or `q=x`, isn't
// acceptable
function isAcceptableMediaRange({ mediaType, parameterNames, quality }) {
  if (!(quality > 0)) {
    return false
  }

  if (WILDCARD_MEDIA_RANGES.has(mediaType)) {
    return true
  }

  return mediaType === JSON_API_MEDIA_TYPE && onlySupported(parameterNames)
}

function onlySupported(parameterNames) {
  return parameterNames.every((name) => SUPPORTED_PARAMETERS.has(name))
}

// A deliberately small parser that splits on ";" and "=" with no regular
// expressions, so a long header costs linear time. The weight `q`, and
// anything after it, are Accept parameters rather than media type parameters
// (RFC 9110, section 12.5.1).
function parseMediaType(value) {
  const [mediaType, ...parameters] = value.split(';')
  const parameterNames = []
  let quality = 1

  for (const parameter of parameters) {
    const [rawName, rawValue = ''] = parameter.split('=')
    const name = rawName.trim().toLowerCase()

    if (name === 'q') {
      quality = Number.parseFloat(rawValue)
      break
    }

    parameterNames.push(name)
  }

  return {
    mediaType: mediaType.trim().toLowerCase(),
    parameterNames,
    quality
  }
}
