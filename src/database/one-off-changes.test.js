import { LockManager } from 'mongo-locks'
import { Collection, MongoServerError } from 'mongodb'

import { collectionNames } from '#/database/collection-names.js'
import {
  applyOneOffChanges,
  oneOffChanges
} from '#/database/one-off-changes.js'
import { setUpDatabase } from '#/database/set-up.js'
import { newId } from '#/repositories/ids.js'
import { connectToTestDatabase } from '#test/helpers/test-database.js'

const NOW = new Date('2026-12-10T09:00:00.000Z')
const LATER = new Date('2026-12-11T09:00:00.000Z')
const NO_CHANGES = Object.freeze([])

function silentLogger() {
  return { info: vi.fn(), warn: vi.fn() }
}

function change(name, run = vi.fn().mockResolvedValue(undefined)) {
  return { name, run }
}

describe('#one-off data changes (ADR 0008)', () => {
  let testDatabase
  let db

  beforeAll(async () => {
    testDatabase = await connectToTestDatabase()
    db = testDatabase.db
    // Every collection, with its validator and indexes, and no one-off
    // changes of its own
    await setUpDatabase({
      db,
      locker: new LockManager(db.collection('mongo-locks')),
      logger: silentLogger(),
      oneOffChanges: NO_CHANGES
    })
  })

  beforeEach(async () => {
    await db.collection(collectionNames.databaseChanges).deleteMany({})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await testDatabase.drop()
  })

  function recorded() {
    return db
      .collection(collectionNames.databaseChanges)
      .find({}, { projection: { _id: 0 } })
      .sort({ appliedDateTime: 1, name: 1 })
      .toArray()
  }

  function apply(changes, { now = NOW, logger = silentLogger() } = {}) {
    return applyOneOffChanges({ db, logger, now }, changes)
  }

  test('the changes in code, in order, are removing the replaced categories and adding the starting records', () => {
    expect(oneOffChanges.map(({ name }) => name)).toEqual([
      '2026-12-remove-replaced-categories',
      '2026-12-add-starting-records'
    ])
    expect(Object.isFrozen(oneOffChanges)).toBe(true)
  })

  test('runs each change that is not recorded, in order, and records its name with when it ran', async () => {
    const order = []
    const first = change(
      '2026-01-first',
      vi.fn(async () => order.push('first'))
    )
    const second = change(
      '2026-01-second',
      vi.fn(async () => order.push('second'))
    )
    const logger = silentLogger()

    await apply([first, second], { logger })

    expect(order).toEqual(['first', 'second'])
    expect(await recorded()).toEqual([
      { name: '2026-01-first', appliedDateTime: NOW },
      { name: '2026-01-second', appliedDateTime: NOW }
    ])
    expect(logger.info.mock.calls.flat()).toEqual([
      'Applied the one-off data change 2026-01-first',
      'Applied the one-off data change 2026-01-second'
    ])
  })

  test('gives each change the database, the logger and the time', async () => {
    const logger = silentLogger()
    const example = change('2026-01-example')

    await apply([example], { logger })

    expect(example.run).toHaveBeenCalledWith({ db, logger, now: NOW })
  })

  test('starting twice runs nothing the second time, and records each change once', async () => {
    const first = change('2026-01-first')
    const second = change('2026-01-second')

    await apply([first, second])
    await apply([first, second], { now: LATER })

    expect(first.run).toHaveBeenCalledTimes(1)
    expect(second.run).toHaveBeenCalledTimes(1)
    expect(await recorded()).toEqual([
      { name: '2026-01-first', appliedDateTime: NOW },
      { name: '2026-01-second', appliedDateTime: NOW }
    ])
  })

  test('a new change added later runs once, and the ones that have run do not', async () => {
    const first = change('2026-01-first')
    await apply([first])
    const added = change('2026-02-added')

    await apply([first, added], { now: LATER })

    expect(first.run).toHaveBeenCalledTimes(1)
    expect(added.run).toHaveBeenCalledTimes(1)
    expect(await recorded()).toEqual([
      { name: '2026-01-first', appliedDateTime: NOW },
      { name: '2026-02-added', appliedDateTime: LATER }
    ])
  })

  test('a failing change stops the rest, is thrown, and is not recorded, so it runs again next time', async () => {
    const failure = new Error('Example failure')
    const before = change('2026-01-before')
    const failing = change(
      '2026-01-failing',
      vi.fn().mockRejectedValue(failure)
    )
    const after = change('2026-01-after')

    await expect(apply([before, failing, after])).rejects.toBe(failure)

    expect(after.run).not.toHaveBeenCalled()
    expect(await recorded()).toEqual([
      { name: '2026-01-before', appliedDateTime: NOW }
    ])

    failing.run.mockResolvedValue(undefined)
    await apply([before, failing, after], { now: LATER })

    expect(before.run).toHaveBeenCalledTimes(1)
    expect(failing.run).toHaveBeenCalledTimes(2)
    expect(after.run).toHaveBeenCalledTimes(1)
    expect(await recorded()).toEqual([
      { name: '2026-01-before', appliedDateTime: NOW },
      { name: '2026-01-after', appliedDateTime: LATER },
      { name: '2026-01-failing', appliedDateTime: LATER }
    ])
  })

  test('a change that stopped between running and being recorded runs again, so each change must be safe to repeat', async () => {
    const example = change('2026-01-example')
    vi.spyOn(Collection.prototype, 'insertOne').mockRejectedValueOnce(
      new MongoServerError({ message: 'Stopped' })
    )

    await expect(apply([example])).rejects.toThrow('Stopped')
    expect(await recorded()).toEqual([])

    await apply([example])

    expect(example.run).toHaveBeenCalledTimes(2)
    expect(await recorded()).toHaveLength(1)
  })

  test('a name that is already recorded when it is recorded again is not a failure', async () => {
    const example = change(
      '2026-01-example',
      vi.fn(async () => {
        await db.collection(collectionNames.databaseChanges).insertOne({
          _id: newId(),
          name: '2026-01-example',
          appliedDateTime: NOW
        })
      })
    )

    await expect(apply([example], { now: LATER })).resolves.toBeUndefined()

    expect(await recorded()).toEqual([
      { name: '2026-01-example', appliedDateTime: NOW }
    ])
  })

  test('refuses 2 changes with the same name, before running any', async () => {
    const first = change('2026-01-same')
    const second = change('2026-01-same')

    await expect(apply([first, second])).rejects.toThrow(
      'Every one-off data change needs its own name'
    )

    expect(first.run).not.toHaveBeenCalled()
  })

  test('the database refuses to record a name twice', async () => {
    const collection = db.collection(collectionNames.databaseChanges)
    await collection.insertOne({
      _id: newId(),
      name: '2026-01-example',
      appliedDateTime: NOW
    })

    await expect(
      collection.insertOne({
        _id: newId(),
        name: '2026-01-example',
        appliedDateTime: LATER
      })
    ).rejects.toMatchObject({ code: 11000 })
  })
})
