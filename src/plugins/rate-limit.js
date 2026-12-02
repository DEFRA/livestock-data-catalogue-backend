import Boom from '@hapi/boom'

import { createFixedWindowCounter } from '#/common/helpers/fixed-window-counter.js'
import { logSecurityEvent } from '#/common/helpers/logging/security-event.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'

const PLUGIN_NAME = 'rate-limit'
const ONE_MINUTE_IN_MILLISECONDS = 60_000
// Far more users than one instance serves in a minute, so it bounds memory
// without ever dropping a real user's count
const MAX_COUNTED_USERS_AND_KINDS = 10_000
// Every change is rate-limited (API, section 10). Any method that isn't a
// read counts as a change, including '*' (every method) and custom methods.
const READ_METHODS = new Set(['get', 'head', 'options'])

/**
 * The kinds of route with their own per-user limit (API, section 10). A
 * route says which applies with `rateLimitedAs`. Each kind is counted
 * separately. People searches have the same limit as other searches.
 * Finding or adding a keyword has its own, higher limit, because one
 * keywords save can add up to 30 keywords (A8).
 */
export const rateLimitKinds = Object.freeze({
  searches: 'searches',
  peopleSearches: 'peopleSearches',
  changes: 'changes',
  keywords: 'keywords'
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
 * Every route that changes data (any method other than GET, HEAD or OPTIONS)
 * must name a limit, or the service won't start.
 * Over the limit: 429 TOO_MANY_REQUESTS with Retry-After, logged as a
 * security event. CDP's own limits cover only public frontends and the API
 * Gateway (BQ16).
 */
export const rateLimiter = {
  plugin: {
    name: PLUGIN_NAME,
    register: (
      server,
      { searchesPerMinute, changesPerMinute, keywordsPerMinute }
    ) => {
      const limits = new Map([
        [rateLimitKinds.searches, searchesPerMinute],
        [rateLimitKinds.peopleSearches, searchesPerMinute],
        [rateLimitKinds.changes, changesPerMinute],
        [rateLimitKinds.keywords, keywordsPerMinute]
      ])
      const counter = createFixedWindowCounter({
        windowMilliseconds: ONE_MINUTE_IN_MILLISECONDS,
        maxKeys: MAX_COUNTED_USERS_AND_KINDS,
        now: () => Date.now()
      })

      server.ext('onPreStart', () => assertEveryLimitIsKnown(server, limits))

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

// A route that names a kind with no limit would never be limited, and a
// change that names no limit would be unlimited
function assertEveryLimitIsKnown(server, limits) {
  const routes = server.table()
  const unknown = routes.filter((route) => {
    const kind = route.settings.plugins[PLUGIN_NAME]?.kind
    return kind !== undefined && !limits.has(kind)
  })
  const unlimitedChanges = routes.filter(
    (route) =>
      !READ_METHODS.has(route.method) &&
      route.settings.plugins[PLUGIN_NAME]?.kind === undefined
  )

  if (unknown.length > 0) {
    throw new Error(
      `These routes name a rate limit that doesn't exist: ${namesOf(unknown)}`
    )
  }

  if (unlimitedChanges.length > 0) {
    throw new Error(
      `These changes need a rate limit (rateLimitedAs): ${namesOf(unlimitedChanges)}`
    )
  }
}

function namesOf(routes) {
  return routes
    .map((route) => `${route.method.toUpperCase()} ${route.path}`)
    .join(', ')
}
