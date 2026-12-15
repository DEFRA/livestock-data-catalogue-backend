import Boom from '@hapi/boom'

import { createFixedWindowCounter } from '#/common/helpers/fixed-window-counter.js'
import { logSecurityEvent } from '#/common/helpers/logging/security-event.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'

const PLUGIN_NAME = 'rate-limit'
const ONE_MINUTE_IN_MILLISECONDS = 60_000
const MAX_COUNTED_USERS_AND_KINDS = 10_000
const READ_METHODS = new Set(['get', 'head', 'options'])

export const rateLimitKinds = Object.freeze({
  searches: 'searches',
  peopleSearches: 'peopleSearches',
  changes: 'changes',
  keywords: 'keywords'
})

export function rateLimitedAs(kind) {
  return { [PLUGIN_NAME]: { kind } }
}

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
