import { DirectoryUnavailableError } from '#/clients/directory-failures.js'
import { MAX_IDS_PER_LOOKUP } from '#/clients/microsoft-graph.js'
import { MILLISECONDS_IN_A_SECOND } from '#/common/constants/time.js'
import { createExpiringCache } from '#/common/helpers/expiring-cache.js'
import { inGroups } from '#/common/helpers/in-groups.js'

export const directoryStatuses = Object.freeze({
  found: 'found',
  notFound: 'notFound',
  unavailable: 'unavailable'
})

export const MAX_DIRECTORY_USERS = 25

const MATCHES_PAGE_SIZE = 999
const MAX_MATCHES_PAGES = 5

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

function isDirectoryFailure(error) {
  return error instanceof DirectoryUnavailableError
}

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

  async function readPerson(caller, entraObjectId) {
    const user = await graph.findUser(caller, entraObjectId)
    return user ? remember(user) : rememberNotFound(entraObjectId)
  }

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

  async function searchDirectory(caller, words) {
    const { users } = await graph.searchUsers(caller, words, {
      pageSize: MAX_DIRECTORY_USERS,
      maxPages: 1
    })

    return users.filter((user) => user.name).slice(0, MAX_DIRECTORY_USERS)
  }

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
