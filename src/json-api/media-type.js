// JSON:API 1.1 content negotiation: https://jsonapi.org/format/#content-negotiation
export const JSON_API_MEDIA_TYPE = 'application/vnd.api+json'

// JSON:API allows only `ext` and `profile` as media type parameters. The
// service supports no extensions, so a media type with `ext` is refused too.
const SUPPORTED_PARAMETERS = new Set(['profile'])
// How specifically a media range names JSON:API: 0 means it doesn't match
const EXACT = 3
const APPLICATION_WILDCARD = 2
const ANY_WILDCARD = 1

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
  const jsonApiRanges = mediaRanges.filter(
    ({ mediaType }) => mediaType === JSON_API_MEDIA_TYPE
  )

  // JSON:API: if every JSON:API media type sent has a parameter the service
  // doesn't support, the answer is 406, whatever wildcards are sent too
  if (
    jsonApiRanges.length > 0 &&
    !jsonApiRanges.some(({ parameterNames }) => onlySupported(parameterNames))
  ) {
    return false
  }

  // The most specific range that matches decides (RFC 9110, section
  // 12.5.1), so `application/*;q=0, */*` refuses JSON:API
  let best = { specificity: 0, quality: 0 }

  for (const mediaRange of mediaRanges) {
    const specificity = specificityOf(mediaRange)
    const isBetter =
      specificity > best.specificity ||
      (specificity === best.specificity && mediaRange.quality > best.quality)

    if (specificity > 0 && isBetter) {
      best = { specificity, quality: mediaRange.quality }
    }
  }

  return best.quality > 0
}

function specificityOf({ mediaType, parameterNames }) {
  if (mediaType === JSON_API_MEDIA_TYPE) {
    return onlySupported(parameterNames) ? EXACT : 0
  }

  return (
    { 'application/*': APPLICATION_WILDCARD, '*/*': ANY_WILDCARD }[mediaType] ??
    0
  )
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
      // A weight that isn't a number, such as `q=x`, counts as 0
      quality = Number.parseFloat(rawValue) || 0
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
