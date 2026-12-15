import { catalogueRoles } from '#/common/constants/roles.js'
import { ENTRA_STRATEGY } from '#/common/constants/auth.js'
import { answersPlainJson } from '#/json-api/plain-json-route.js'

const HEALTH_CHECK_ROUTE = 'GET /health'
const LOG_LEVELS_THAT_KEEP_WARNINGS = new Set([
  'warn',
  'info',
  'debug',
  'trace'
])

export function findUnsafeSettings({
  environment,
  nodeEnv,
  log,
  auditEnabled
}) {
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

export function assertEveryRouteIsProtected(server) {
  const unprotectedRoutes = findUnprotectedRoutes(server)

  if (unprotectedRoutes.length > 0) {
    throw new Error(
      `Every route except ${HEALTH_CHECK_ROUTE} must need a token and name its catalogue roles or use the "everyone" marker: ${unprotectedRoutes.join(', ')}`
    )
  }
}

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
