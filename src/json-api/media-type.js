export const JSON_API_MEDIA_TYPE = 'application/vnd.api+json'

const SUPPORTED_PARAMETERS = new Set(['profile'])
const EXACT = 3
const APPLICATION_WILDCARD = 2
const ANY_WILDCARD = 1

export function isJsonApiContentType(contentTypeHeader) {
  if (typeof contentTypeHeader !== 'string') {
    return false
  }

  const { mediaType, parameterNames } = parseMediaType(contentTypeHeader)
  return mediaType === JSON_API_MEDIA_TYPE && onlySupported(parameterNames)
}

export function acceptsJsonApi(acceptHeader) {
  if (typeof acceptHeader !== 'string' || acceptHeader.trim() === '') {
    return true
  }

  const mediaRanges = acceptHeader.split(',').map(parseMediaType)
  const jsonApiRanges = mediaRanges.filter(
    ({ mediaType }) => mediaType === JSON_API_MEDIA_TYPE
  )

  if (
    jsonApiRanges.length > 0 &&
    !jsonApiRanges.some(({ parameterNames }) => onlySupported(parameterNames))
  ) {
    return false
  }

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

function parseMediaType(value) {
  const [mediaType, ...parameters] = value.split(';')
  const parameterNames = []
  let quality = 1

  for (const parameter of parameters) {
    const [rawName, rawValue = ''] = parameter.split('=')
    const name = rawName.trim().toLowerCase()

    if (name === 'q') {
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
