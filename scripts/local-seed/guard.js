// Where the local seed may run (BD11, BD18): made-up catalogue data is only
// ever loaded into a MongoDB on this computer, or Compose's, and never into
// a CDP environment. Every check fails closed, and no refusal repeats the
// value it refused, so a password or a server's name is never printed.

const LOCAL_ENVIRONMENT = 'local'
const MONGODB_SCHEME = 'mongodb://'

// The MongoDB hosts the seed may use: this computer, by name or loopback
// address, or Compose's `mongodb` service
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', 'mongodb'])
const LOCAL_HOST_AND_PORT =
  /^(?:localhost|127\.0\.0\.1|\[::1\]|mongodb)(?::\d{1,5})?$/

// A connection string's parts: who and where, the path, and the options
const CONNECTION_STRING =
  /^mongodb:\/\/(?<authority>[^/?#]*)(?<path>\/[^?#]*)?(?:\?(?<options>[^#]*))?$/
// The path may only name a database
const DATABASE_PATH = /^\/[\w-]*$/
const CREDENTIALS_SEPARATOR = '@'

// The options the seed allows, none of which can send it to another
// computer, as `proxyHost` could. MongoDB reads option names in any case
const ALLOWED_OPTIONS = new Set(
  [
    'directConnection',
    'replicaSet',
    'retryWrites',
    'w',
    'readPreference',
    'serverSelectionTimeoutMS',
    'connectTimeoutMS'
  ].map((option) => option.toLowerCase())
)

// What MongoDB's router in a sharded cluster says it is
const SHARDED_CLUSTER_ROUTER = 'isdbgrid'
const PORT_SEPARATOR = ':'

const REFUSED = 'Seeding refused:'
export const refusals = Object.freeze({
  environment: `${REFUSED} ENVIRONMENT must be local. The seed only loads made-up data into a local MongoDB, never into a CDP environment`,
  scheme: `${REFUSED} MONGO_URI must start with mongodb://, so it names its server rather than looking one up (mongodb+srv)`,
  credentials: `${REFUSED} MONGO_URI holds a user name or password, so it isn't the local MongoDB, which needs neither`,
  host: `${REFUSED} MONGO_URI must name one local MongoDB: localhost, 127.0.0.1, [::1] or Compose's mongodb, with an optional port`,
  path: `${REFUSED} MONGO_URI may only name a database after its host`,
  options: `${REFUSED} MONGO_URI may only have these options: directConnection, replicaSet, retryWrites, w, readPreference, serverSelectionTimeoutMS and connectTimeoutMS`,
  server: `${REFUSED} MongoDB says it, or another member of its replica set, runs somewhere other than this computer or Compose`,
  router: `${REFUSED} MongoDB is a sharded cluster's router, which a local MongoDB never is`
})

/**
 * Why the seed mustn't run in this environment, or `null` when it may:
 * only when ENVIRONMENT is exactly `local`. It has no default, so a missing
 * value is refused (BD18).
 * @param {unknown} environment ENVIRONMENT's value
 * @returns {string | null}
 */
export function environmentRefusal(environment) {
  return environment === LOCAL_ENVIRONMENT ? null : refusals.environment
}

function hasOnlyAllowedOptions(options = '') {
  return [...new URLSearchParams(options).keys()].every((option) =>
    ALLOWED_OPTIONS.has(option.toLowerCase())
  )
}

/**
 * Why the seed mustn't use this MongoDB connection string, or `null` when
 * it may: `mongodb://`, no user name or password, exactly one local host
 * with an optional port, at most a database name, and only options that
 * can't reach another computer.
 * @param {unknown} uri MONGO_URI's value
 * @returns {string | null}
 */
export function mongoUriRefusal(uri) {
  if (typeof uri !== 'string' || !uri.startsWith(MONGODB_SCHEME)) {
    return refusals.scheme
  }

  const parts = CONNECTION_STRING.exec(uri)?.groups
  if (!parts) {
    return refusals.host
  }
  if (parts.authority.includes(CREDENTIALS_SEPARATOR)) {
    return refusals.credentials
  }
  if (!LOCAL_HOST_AND_PORT.test(parts.authority)) {
    return refusals.host
  }
  if (parts.path !== undefined && !DATABASE_PATH.test(parts.path)) {
    return refusals.path
  }

  return hasOnlyAllowedOptions(parts.options) ? null : refusals.options
}

function hostOf(hostAndPort) {
  const separator = hostAndPort.lastIndexOf(PORT_SEPARATOR)
  return separator === -1 ? hostAndPort : hostAndPort.slice(0, separator)
}

function membersOf({ hosts = [], passives = [], arbiters = [], me }) {
  return [...hosts, ...passives, ...arbiters, ...(me ? [me] : [])]
}

/**
 * Why the seed mustn't write to this MongoDB server, or `null` when it may,
 * from what it says about itself (`hello`): it must name its replica set
 * members, and every one must be on this computer or Compose's `mongodb`,
 * which catches a tunnel to another server, or a `mongodb` host name that
 * finds another computer. A server that names no members can't be proved
 * local, so it is refused (the seed needs a replica set for its
 * transaction anyway).
 * @param {{ msg?: string, hosts?: string[], passives?: string[], arbiters?: string[], me?: string }} hello
 * @returns {string | null}
 */
export function serverRefusal(hello) {
  if (hello.msg === SHARDED_CLUSTER_ROUTER) {
    return refusals.router
  }

  const members = membersOf(hello)
  const allLocal =
    members.length > 0 &&
    members.every((member) => LOCAL_HOSTS.has(hostOf(member)))
  return allLocal ? null : refusals.server
}
