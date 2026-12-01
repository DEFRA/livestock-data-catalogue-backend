import { MICROSOFT_GRAPH_ORIGIN } from '#/common/constants/microsoft-graph.js'

// The longest names stay in memory: the 10 minutes the backend plan and the
// privacy information give (BQ17)
export const MAX_PEOPLE_CACHE_SECONDS = 600

// An audience for the AWS web identity token: one value with no spaces, as
// the federated credential on the App Registration has it
const AUDIENCE_PATTERN = /^\S{1,200}$/

function withoutTrailingSlashes(text) {
  let end = text.length
  while (end > 0 && text[end - 1] === '/') {
    end -= 1
  }
  return text.slice(0, end)
}

function isGraphBaseUrl(value) {
  if (typeof value !== 'string' || !URL.canParse(value)) {
    return false
  }

  const url = new URL(value)

  return (
    url.origin === MICROSOFT_GRAPH_ORIGIN &&
    value.startsWith(`${MICROSOFT_GRAPH_ORIGIN}/`) &&
    url.username === '' &&
    url.password === '' &&
    url.search === '' &&
    url.hash === ''
  )
}

// Microsoft Graph's base address, such as `https://graph.microsoft.com/v1.0`.
// It must start with Graph's origin and a path, so a Graph token can never be
// sent anywhere else (P5). Any slash at the end is dropped, so addresses are
// built the same way whatever the setting
export const convictValidateMicrosoftGraphUrl = {
  name: 'microsoft-graph-url',
  coerce: withoutTrailingSlashes,
  validate: function validateMicrosoftGraphUrl(value) {
    if (!isGraphBaseUrl(value)) {
      throw new Error(
        `must start with ${MICROSOFT_GRAPH_ORIGIN}/ and a version, such as ${MICROSOFT_GRAPH_ORIGIN}/v1.0, with no query or fragment`
      )
    }
  }
}

export const convictValidateAudience = {
  name: 'audience',
  validate: function validateAudience(value) {
    if (typeof value !== 'string' || !AUDIENCE_PATTERN.test(value)) {
      throw new Error('must be one value of 1 to 200 characters with no spaces')
    }
  }
}

// How long names stay in memory, in seconds: 1 to 600
export const convictValidatePeopleCacheSeconds = {
  name: 'people-cache-seconds',
  coerce: Number,
  validate: function validatePeopleCacheSeconds(value) {
    if (
      !Number.isInteger(value) ||
      value < 1 ||
      value > MAX_PEOPLE_CACHE_SECONDS
    ) {
      throw new Error(
        `must be a whole number from 1 to ${MAX_PEOPLE_CACHE_SECONDS}`
      )
    }
  }
}
