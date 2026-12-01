import {
  DirectoryUnavailableError,
  directoryFailures
} from '#/clients/directory-failures.js'
import {
  MAX_DIRECTORY_USERS,
  createPeopleDirectory,
  directoryStatuses
} from '#/clients/people-directory.js'

const caller = Object.freeze({
  userId: '00000000-0000-4000-8000-000000000001',
  accessToken: 'access.token'
})
const TEN_MINUTES_IN_SECONDS = 600

function entraObjectId(number) {
  return `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`
}

function directoryUser(number, overrides = {}) {
  return {
    id: entraObjectId(number),
    name: `Example Person ${number}`,
    emailAddress: `example.person.${number}@example.gov.uk`,
    ...overrides
  }
}

function unavailable() {
  return new DirectoryUnavailableError(directoryFailures.graphTimedOut)
}

describe('#createPeopleDirectory', () => {
  let time
  let graph

  function peopleDirectory(cacheSeconds = TEN_MINUTES_IN_SECONDS) {
    return createPeopleDirectory({ graph, cacheSeconds, now: () => time })
  }

  beforeEach(() => {
    time = 1_000_000
    graph = {
      findUser: vi.fn(),
      // Knows everyone except number 99, who has left
      findUsers: vi.fn(async (_caller, ids) =>
        ids
          .filter((id) => id !== entraObjectId(99))
          .map((id) => directoryUser(Number(id.slice(-12))))
      ),
      searchUsers: vi.fn()
    }
  })

  describe('reading one person, to register them', () => {
    test('gives their name and email address', async () => {
      graph.findUser.mockResolvedValue(directoryUser(1))

      await expect(
        peopleDirectory().readPerson(caller, entraObjectId(1))
      ).resolves.toEqual({
        status: directoryStatuses.found,
        name: 'Example Person 1',
        emailAddress: 'example.person.1@example.gov.uk'
      })
      expect(graph.findUser).toHaveBeenCalledWith(caller, entraObjectId(1))
    })

    test('says a person Entra ID does not know is not found', async () => {
      graph.findUser.mockResolvedValue(null)

      await expect(
        peopleDirectory().readPerson(caller, entraObjectId(1))
      ).resolves.toEqual({
        status: directoryStatuses.notFound,
        name: null,
        emailAddress: null
      })
    })

    test('fails when Entra ID cannot be reached, so registering fails closed', async () => {
      graph.findUser.mockRejectedValue(unavailable())

      await expect(
        peopleDirectory().readPerson(caller, entraObjectId(1))
      ).rejects.toBeInstanceOf(DirectoryUnavailableError)
    })
  })

  describe('describing people, to show them', () => {
    test('gives each person their details, asking Graph for 15 at a time', async () => {
      const ids = Array.from({ length: 31 }, (_, index) =>
        entraObjectId(index + 1)
      )

      const { details, failure } = await peopleDirectory().describePeople(
        caller,
        ids
      )

      expect(failure).toBeNull()
      expect(details.size).toBe(31)
      expect(details.get(entraObjectId(31))).toEqual({
        status: directoryStatuses.found,
        name: 'Example Person 31',
        emailAddress: 'example.person.31@example.gov.uk'
      })
      expect(
        graph.findUsers.mock.calls.map(([, group]) => group.length)
      ).toEqual([15, 15, 1])
    })

    test('asks for each person once, however often they appear', async () => {
      await peopleDirectory().describePeople(caller, [
        entraObjectId(1),
        entraObjectId(1)
      ])

      expect(graph.findUsers).toHaveBeenCalledWith(caller, [entraObjectId(1)])
    })

    test('says a person who has left is not found', async () => {
      const { details } = await peopleDirectory().describePeople(caller, [
        entraObjectId(99)
      ])

      expect(details.get(entraObjectId(99))).toEqual({
        status: directoryStatuses.notFound,
        name: null,
        emailAddress: null
      })
    })

    test('keeps details for the cache time, then asks Graph again', async () => {
      const directory = peopleDirectory(60)
      await directory.describePeople(caller, [
        entraObjectId(1),
        entraObjectId(99)
      ])

      time += 59_999
      const kept = await directory.describePeople(caller, [
        entraObjectId(1),
        entraObjectId(99)
      ])
      expect(graph.findUsers).toHaveBeenCalledTimes(1)
      expect(kept.details.get(entraObjectId(1)).status).toBe(
        directoryStatuses.found
      )
      expect(kept.details.get(entraObjectId(99)).status).toBe(
        directoryStatuses.notFound
      )

      time += 1
      await directory.describePeople(caller, [entraObjectId(1)])
      expect(graph.findUsers).toHaveBeenCalledTimes(2)
    })

    test('keeps at most 5,000 people, dropping the oldest', async () => {
      const directory = peopleDirectory()
      const ids = Array.from({ length: 5001 }, (_, index) =>
        entraObjectId(index + 100)
      )
      await directory.describePeople(caller, ids)
      graph.findUsers.mockClear()

      await directory.describePeople(caller, [entraObjectId(100)])
      await directory.describePeople(caller, [entraObjectId(5100)])

      expect(graph.findUsers).toHaveBeenCalledTimes(1)
      expect(graph.findUsers).toHaveBeenCalledWith(caller, [entraObjectId(100)])
    })

    test('shows people as unavailable when Graph fails, and gives back the failure to log', async () => {
      const failure = unavailable()
      graph.findUsers.mockRejectedValue(failure)

      const result = await peopleDirectory().describePeople(caller, [
        entraObjectId(1)
      ])

      expect(result.failure).toBe(failure)
      expect(result.details.get(entraObjectId(1))).toEqual({
        status: directoryStatuses.unavailable,
        name: null,
        emailAddress: null
      })
    })

    test('never keeps a failure, so the next request asks Graph again', async () => {
      graph.findUsers.mockRejectedValueOnce(unavailable())
      const directory = peopleDirectory()
      await directory.describePeople(caller, [entraObjectId(1)])

      const { details } = await directory.describePeople(caller, [
        entraObjectId(1)
      ])

      expect(details.get(entraObjectId(1)).status).toBe(directoryStatuses.found)
    })

    test('still shows the people in groups Graph answered when another group fails', async () => {
      graph.findUsers
        .mockRejectedValueOnce(unavailable())
        .mockRejectedValueOnce(unavailable())
      const ids = Array.from({ length: 31 }, (_, index) =>
        entraObjectId(index + 1)
      )

      const { details } = await peopleDirectory().describePeople(caller, ids)

      expect(details.get(entraObjectId(1)).status).toBe(
        directoryStatuses.unavailable
      )
      expect(details.get(entraObjectId(16)).status).toBe(
        directoryStatuses.unavailable
      )
      expect(details.get(entraObjectId(31)).status).toBe(
        directoryStatuses.found
      )
    })

    test('passes on an error that is not a directory failure', async () => {
      const bug = new TypeError('a coding mistake')
      graph.findUsers.mockRejectedValue(bug)

      await expect(
        peopleDirectory().describePeople(caller, [entraObjectId(1)])
      ).rejects.toBe(bug)
    })

    test('asks Graph nothing for no people', async () => {
      const { details } = await peopleDirectory().describePeople(caller, [])

      expect(details.size).toBe(0)
      expect(graph.findUsers).not.toHaveBeenCalled()
    })
  })

  describe('searching the directory, to find someone to register', () => {
    test('gives up to 25 users, each with a name, from one page', async () => {
      graph.searchUsers.mockResolvedValue({
        users: [
          directoryUser(1),
          directoryUser(2, { name: null }),
          ...Array.from({ length: 30 }, (_, index) => directoryUser(index + 3))
        ],
        complete: true
      })

      const users = await peopleDirectory().searchDirectory(caller, ['ex'])

      expect(users).toHaveLength(MAX_DIRECTORY_USERS)
      expect(users.every(({ name }) => name)).toBe(true)
      expect(graph.searchUsers).toHaveBeenCalledWith(caller, ['ex'], {
        pageSize: 25,
        maxPages: 1
      })
    })

    test('keeps no one it found', async () => {
      graph.searchUsers.mockResolvedValue({
        users: [directoryUser(1)],
        complete: true
      })
      const directory = peopleDirectory()

      await directory.searchDirectory(caller, ['ex'])
      await directory.describePeople(caller, [entraObjectId(1)])

      expect(graph.findUsers).toHaveBeenCalledTimes(1)
    })
  })

  describe('finding matching people, for the registered people search', () => {
    test('reads up to 5 pages of 999 and gives each match with their details', async () => {
      graph.searchUsers.mockResolvedValue({
        users: [directoryUser(1), directoryUser(2)],
        complete: false
      })

      const { matches, complete } = await peopleDirectory().findMatchingPeople(
        caller,
        ['ex']
      )

      expect(complete).toBe(false)
      expect([...matches.keys()]).toEqual([entraObjectId(1), entraObjectId(2)])
      expect(matches.get(entraObjectId(2))).toEqual({
        status: directoryStatuses.found,
        name: 'Example Person 2',
        emailAddress: 'example.person.2@example.gov.uk'
      })
      expect(graph.searchUsers).toHaveBeenCalledWith(caller, ['ex'], {
        pageSize: 999,
        maxPages: 5
      })
    })
  })
})
