import { DirectoryUnavailableError } from '#/clients/directory-failures.js'
import { MAX_IDS_PER_LOOKUP } from '#/clients/microsoft-graph.js'
import { MILLISECONDS_IN_A_SECOND } from '#/common/constants/time.js'
import { createExpiringCache } from '#/common/helpers/expiring-cache.js'

/**
 * Whether a person's name and email address could be read from Microsoft
 * Entra ID (API, section 7): `notFound` when it doesn't know them, such as
 * someone who has left, and `unavailable` when it couldn't be reached.
 */
export const directoryStatuses = Object.freeze({
  found: 'found',
  notFound: 'notFound',
  unavailable: 'unavailable'
})

/** The most users a directory search gives (API, section 6.3). */
export const MAX_DIRECTORY_USERS = 25

// The registered people search reads every matching user in Entra ID, a
// page of 999 at a time, up to this many pages, then finds which are
// registered
const MATCHES_PAGE_SIZE = 999
const MAX_MATCHES_PAGES = 5

// Names and email addresses are kept in memory, on each instance, for at
// most PEOPLE_CACHE_SECONDS, and for at most this many people at once
const MAX_KEPT_PEOPLE = 5000

const NOT_FOUND = Object.freeze({
  status: directoryStatuses.notFound,
  name: null,
  emailAddress: null
})
const UNAVAILABLE = Object.freeze({
  status: directoryStatuses.unavailable,
  name: null,
  emailAddress: null
})

function found({ name, emailAddress }) {
  return Object.freeze({ status: directoryStatuses.found, name, emailAddress })
}

function inGroups(items, size) {
  const groups = []
  for (let start = 0; start < items.length; start += size) {
    groups.push(items.slice(start, start + size))
  }
  return groups
}

function isDirectoryFailure(error) {
  return error instanceof DirectoryUnavailableError
}

// Marks the people in each group Graph couldn't answer for as
// `unavailable`, and gives back the first directory failure, to log. Any
// other error is a coding mistake, so it's thrown
function markUnavailable(outcomes, groups, details) {
  let failure = null

  for (const [index, { status, reason }] of outcomes.entries()) {
    if (status === 'fulfilled') {
      continue
    }
    if (!isDirectoryFailure(reason)) {
      throw reason
    }
    failure ??= reason
    for (const entraObjectId of groups[index]) {
      details.set(entraObjectId, UNAVAILABLE)
    }
  }

  return failure
}

/**
 * People's names and email addresses from Microsoft Entra ID, for the
 * people API (S03, API, section 7). Nothing from it is ever stored or
 * logged: names and email addresses are kept only in a bounded in-memory
 * cache, for `cacheSeconds`, so busy pages don't call Graph again and
 * again. A person Entra ID doesn't know is remembered as not found for the
 * same time. Failures are never kept.
 * @param {object} settings
 * @param {ReturnType<typeof import('#/clients/microsoft-graph.js').createMicrosoftGraphClient>} settings.graph
 * @param {number} settings.cacheSeconds
 * @param {() => number} [settings.now]
 */
export function createPeopleDirectory({ graph, cacheSeconds, now = Date.now }) {
  const people = createExpiringCache({ maxEntries: MAX_KEPT_PEOPLE, now })
  const lifetimeMilliseconds = cacheSeconds * MILLISECONDS_IN_A_SECOND

  function remember(user) {
    const details = found(user)
    people.set(user.id, details, lifetimeMilliseconds)
    return details
  }

  function rememberNotFound(entraObjectId) {
    people.set(entraObjectId, NOT_FOUND, lifetimeMilliseconds)
    return NOT_FOUND
  }

  async function lookUp(caller, entraObjectIds, details) {
    const users = await graph.findUsers(caller, entraObjectIds)

    for (const user of users) {
      details.set(user.id, remember(user))
    }

    for (const entraObjectId of entraObjectIds) {
      if (!details.has(entraObjectId)) {
        details.set(entraObjectId, rememberNotFound(entraObjectId))
      }
    }
  }

  /**
   * One person's details, to register them. Throws a
   * `DirectoryUnavailableError` if Entra ID can't be used, because
   * registering can't go ahead without it (fail closed).
   * @param {{ userId: string, accessToken: string }} caller
   * @param {string} entraObjectId
   * @returns {Promise<{ status: string, name: string | null, emailAddress: string | null }>}
   */
  async function readPerson(caller, entraObjectId) {
    const user = await graph.findUser(caller, entraObjectId)
    return user ? remember(user) : rememberNotFound(entraObjectId)
  }

  /**
   * The details of each of these people, to show them. Never throws for a
   * directory failure: the people it couldn't read are `unavailable`, and
   * the failure is given back to log.
   * @param {{ userId: string, accessToken: string }} caller
   * @param {string[]} entraObjectIds
   * @returns {Promise<{ details: Map<string, object>, failure: DirectoryUnavailableError | null }>}
   */
  async function describePeople(caller, entraObjectIds) {
    const details = new Map()
    const missing = []

    for (const entraObjectId of new Set(entraObjectIds)) {
      const kept = people.get(entraObjectId)
      if (kept) {
        details.set(entraObjectId, kept)
      } else {
        missing.push(entraObjectId)
      }
    }

    const groups = inGroups(missing, MAX_IDS_PER_LOOKUP)
    const outcomes = await Promise.allSettled(
      groups.map((group) => lookUp(caller, group, details))
    )
    const failure = markUnavailable(outcomes, groups, details)

    return { details, failure }
  }

  /**
   * Users in Entra ID whose name matches the search words, to find someone
   * to register: at most 25, each with a name. Nothing is kept. Throws a
   * `DirectoryUnavailableError` if Entra ID can't be used.
   * @param {{ userId: string, accessToken: string }} caller
   * @param {string[]} words
   * @returns {Promise<{ id: string, name: string, emailAddress: string | null }[]>}
   */
  async function searchDirectory(caller, words) {
    const { users } = await graph.searchUsers(caller, words, {
      pageSize: MAX_DIRECTORY_USERS,
      maxPages: 1
    })

    return users.filter((user) => user.name).slice(0, MAX_DIRECTORY_USERS)
  }

  /**
   * Everyone in Entra ID whose name matches the search words, by Entra
   * Object ID, with their details, to find which are registered. Only the
   * first 5 pages of 999 are read, so `complete` says whether there were
   * more. Nothing is kept. Throws a `DirectoryUnavailableError` if Entra ID
   * can't be used, because "no matches" would be wrong.
   * @param {{ userId: string, accessToken: string }} caller
   * @param {string[]} words
   * @returns {Promise<{ matches: Map<string, object>, complete: boolean }>}
   */
  async function findMatchingPeople(caller, words) {
    const { users, complete } = await graph.searchUsers(caller, words, {
      pageSize: MATCHES_PAGE_SIZE,
      maxPages: MAX_MATCHES_PAGES
    })

    return {
      matches: new Map(users.map((user) => [user.id, found(user)])),
      complete
    }
  }

  return { readPerson, describePeople, searchDirectory, findMatchingPeople }
}
