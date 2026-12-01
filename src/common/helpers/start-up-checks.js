import { catalogueRoles } from '#/common/constants/roles.js'
import { ENTRA_STRATEGY } from '#/common/constants/auth.js'
import { answersPlainJson } from '#/json-api/plain-json-route.js'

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
  // The container image runs in production mode, so a CDP environment set to
  // `local` by mistake can't switch these checks off
  if (environment === 'local') {
    return nodeEnv === 'production'
      ? ['ENVIRONMENT must not be local when NODE_ENV is production']
      : []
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
 * Every route other than `GET /health` must need a Microsoft Entra ID token
 * (the `entra-id` strategy, auth mode `required`), name the catalogue roles
 * it admits or use the "everyone" marker, and answer JSON:API (BD18, threat
 * model T27). Hapi admits any signed-in user to a route that names no role,
 * so this stops one being added by mistake.
 * @param {import('@hapi/hapi').Server} server
 * @returns {string[]} each route that isn't protected, and why
 */
export function findUnprotectedRoutes(server) {
  return server
    .table()
    .filter((route) => !isHealthCheck(route))
    .map((route) => ({
      name: `${route.method.toUpperCase()} ${route.path}`,
      route
    }))
    .map(({ name, route }) => ({
      name,
      problem: protectionProblem(server.auth.lookup(route), route)
    }))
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

// Only the server's own GET /health, not one added for another host
function isHealthCheck(route) {
  return (
    route.method === 'get' && route.path === '/health' && !route.settings.vhost
  )
}

function protectionProblem(auth, route) {
  if (!auth) {
    return 'needs no token'
  }

  if (auth.mode !== 'required') {
    return `auth mode is ${auth.mode}`
  }

  if (auth.strategies.length !== 1 || auth.strategies[0] !== ENTRA_STRATEGY) {
    return `uses the ${auth.strategies.join(', ')} strategy`
  }

  if (answersPlainJson(route)) {
    return 'answers plain JSON'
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
