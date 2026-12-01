import Boom from '@hapi/boom'

import { createFixedWindowCounter } from '#/common/helpers/fixed-window-counter.js'
import { logSecurityEvent } from '#/common/helpers/logging/security-event.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'

const PLUGIN_NAME = 'rate-limit'
const ONE_MINUTE_IN_MILLISECONDS = 60_000
// Far more users than one instance serves in a minute, so it bounds memory
// without ever dropping a real user's count
const MAX_COUNTED_USERS = 10_000

/**
 * The kinds of route with their own per-user limit (API, section 10). A
 * route says which applies with `rateLimitedAs`. Each kind is counted
 * separately. People searches have the same limit as other searches.
 */
export const rateLimitKinds = Object.freeze({
  searches: 'searches',
  peopleSearches: 'peopleSearches',
  changes: 'changes'
})

/**
 * Route `plugins` settings that put a route under one kind of rate limit.
 * @param {keyof typeof rateLimitKinds} kind
 */
export function rateLimitedAs(kind) {
  return { [PLUGIN_NAME]: { kind } }
}

/**
 * Per-user rate limits: a fixed window of one minute for each user and kind
 * of route, held in this instance's memory, with the limits from config.
 * Over the limit: 429 TOO_MANY_REQUESTS with Retry-After, logged as a
 * security event. CDP's own limits cover only public frontends and the API
 * Gateway (BQ16).
 */
export const rateLimiter = {
  plugin: {
    name: PLUGIN_NAME,
    register: (
      server,
      { searchesPerMinute, changesPerMinute, now = () => Date.now() }
    ) => {
      const limits = new Map([
        [rateLimitKinds.searches, searchesPerMinute],
        [rateLimitKinds.peopleSearches, searchesPerMinute],
        [rateLimitKinds.changes, changesPerMinute]
      ])
      const counter = createFixedWindowCounter({
        windowMilliseconds: ONE_MINUTE_IN_MILLISECONDS,
        maxKeys: MAX_COUNTED_USERS,
        now
      })

      server.ext('onPreStart', () => assertKnownKinds(server, limits))

      // After authentication and the role check, so only signed-in users
      // with the route's role are counted, before the request is validated
      server.ext('onPostAuth', (request, h) => {
        const kind = request.route.settings.plugins[PLUGIN_NAME]?.kind

        if (!kind) {
          return h.continue
        }

        const userId = request.auth.credentials?.user?.id
        if (!userId) {
          throw Boom.badImplementation('A rate-limited route has no user')
        }

        const { allowed, retryAfterSeconds } = counter.hit(
          `${kind}:${userId}`,
          limits.get(kind)
        )

        if (allowed) {
          return h.continue
        }

        logSecurityEvent(request, {
          reason: 'ERR_RATE_LIMIT_REACHED',
          message: 'Rate limit reached',
          fields: { rateLimit: { kind } }
        })
        throw jsonApiError([errorObject('TOO_MANY_REQUESTS')], {
          headers: { 'Retry-After': String(retryAfterSeconds) }
        })
      })
    }
  }
}

// A route that names a kind with no limit would never be limited
function assertKnownKinds(server, limits) {
  const unknown = server
    .table()
    .filter((route) => {
      const kind = route.settings.plugins[PLUGIN_NAME]?.kind
      return kind !== undefined && !limits.has(kind)
    })
    .map((route) => `${route.method.toUpperCase()} ${route.path}`)

  if (unknown.length > 0) {
    throw new Error(
      `These routes name a rate limit that doesn't exist: ${unknown.join(', ')}`
    )
  }
}
