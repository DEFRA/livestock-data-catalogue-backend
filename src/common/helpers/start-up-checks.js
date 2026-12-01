import { catalogueRoles } from '#/common/constants/roles.js'

// The one route that needs no token: CDP's container health check
const HEALTH_CHECK_ROUTE = 'GET /health'
const LOG_LEVELS_THAT_KEEP_WARNINGS = new Set([
  'warn',
  'info',
  'debug',
  'trace'
])

/**
 * The settings that would weaken the service outside local development
 * (BD18, threat model A11 and T64): production mode, ECS logs, logging on at
 * `warn` or lower so security events are kept, and auditing on.
 * @param {{ environment: string, nodeEnv?: string, log: { isEnabled: boolean, level: string, format: string }, auditEnabled: boolean }} settings
 * @returns {string[]} what's wrong, or nothing
 */
export function findUnsafeSettings({
  environment,
  nodeEnv,
  log,
  auditEnabled
}) {
  if (environment === 'local') {
    return []
  }

  return [
    [nodeEnv !== 'production', 'NODE_ENV must be production'],
    [log.format !== 'ecs', 'LOG_FORMAT must be ecs'],
    [!log.isEnabled, 'LOG_ENABLED must not be false'],
    [
      !LOG_LEVELS_THAT_KEEP_WARNINGS.has(log.level),
      'LOG_LEVEL must be warn, info, debug or trace'
    ],
    [!auditEnabled, 'CDP_AUDIT_ENABLED must not be false']
  ]
    .filter(([isUnsafe]) => isUnsafe)
    .map(([, problem]) => problem)
}

/**
 * Every route other than `GET /health` must need a token (auth mode
 * `required`) and name the catalogue roles it admits, or the "everyone"
 * marker (BD18, threat model T27). Hapi admits any signed-in user to a route
 * that names no role, so this stops one being added by mistake.
 * @param {import('@hapi/hapi').Server} server
 * @returns {string[]} each route that isn't protected, and why
 */
export function findUnprotectedRoutes(server) {
  return server
    .table()
    .map((route) => ({
      name: `${route.method.toUpperCase()} ${route.path}`,
      auth: server.auth.lookup(route)
    }))
    .filter(({ name }) => name !== HEALTH_CHECK_ROUTE)
    .map(({ name, auth }) => ({ name, problem: protectionProblem(auth) }))
    .filter(({ problem }) => problem !== null)
    .map(({ name, problem }) => `${name} (${problem})`)
}

/**
 * Stops the service starting if a route isn't protected.
 * @param {import('@hapi/hapi').Server} server
 */
export function assertEveryRouteIsProtected(server) {
  const unprotectedRoutes = findUnprotectedRoutes(server)

  if (unprotectedRoutes.length > 0) {
    throw new Error(
      `Every route except ${HEALTH_CHECK_ROUTE} must need a token and name its catalogue roles or use the "everyone" marker: ${unprotectedRoutes.join(', ')}`
    )
  }
}

function protectionProblem(auth) {
  if (!auth) {
    return 'needs no token'
  }

  if (auth.mode !== 'required') {
    return `auth mode is ${auth.mode}`
  }

  if (!auth.access?.length || !auth.access.every(admitsOnlyCatalogueRoles)) {
    return 'names no catalogue role'
  }

  return null
}

// A scope that only forbids roles (`!DataOwner`) admits everyone else, and a
// role that isn't a catalogue role (`DataOwner`) gives no rights in Phase 1
function admitsOnlyCatalogueRoles({ scope }) {
  if (!scope) {
    return false
  }

  const admitted = [...(scope.selection ?? []), ...(scope.required ?? [])]
  return (
    admitted.length > 0 &&
    admitted.every((role) => catalogueRoles.includes(role))
  )
}
