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

  // A clock that gives each reading from a list, then the last one
  function clockOf(...readings) {
    let next = 0
    return () => readings[Math.min(next++, readings.length - 1)]
  }

  function apply(
    changes,
    {
      now = NOW,
      logger = silentLogger(),
      clock = () => 0,
      validatorFallbacks = []
    } = {}
  ) {
    return applyOneOffChanges(
      { db, logger, now, validatorFallbacks },
      changes,
      {
        clock
      }
    )
  }

  test('the changes in code, in order, are removing the replaced categories and adding the starting records', () => {
    expect(oneOffChanges.map(({ name }) => name)).toEqual([
      '2026-12-remove-replaced-categories',
      '2026-12-add-starting-records'
    ])
    expect(Object.isFrozen(oneOffChanges)).toBe(true)
  })

  test('the starting records need the current validators of every collection they write to, and the category removal needs none', () => {
    const [removal, starting] = oneOffChanges

    expect(removal.needsCurrentValidatorsOf).toBeUndefined()
    expect(starting.needsCurrentValidatorsOf).toEqual([
      'organisations',
      'deliveryGroups',
      'dataServices',
      'informationAssets',
      'keywords',
      'dataAssets',
      'dataAssetChanges'
    ])
  })

  test('runs each change that is not recorded, in order, and records its name with when it ran, logging how long each took', async () => {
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

    // Read before and after each change
    await apply([first, second], {
      logger,
      clock: clockOf(1000, 1120, 1120, 1620)
    })

    expect(order).toEqual(['first', 'second'])
    expect(await recorded()).toEqual([
      { name: '2026-01-first', appliedDateTime: NOW },
      { name: '2026-01-second', appliedDateTime: NOW }
    ])
    expect(logger.info.mock.calls.flat()).toEqual([
      'Applied the one-off data change 2026-01-first in 120 ms',
      'Applied the one-off data change 2026-01-second in 500 ms'
    ])
    expect(logger.warn).not.toHaveBeenCalled()
  })

  test('warns when all the changes together take more than 30 seconds, because the set-up lock is not renewed', async () => {
    const logger = silentLogger()

    await apply([change('2026-01-slow')], {
      logger,
      clock: clockOf(0, 30_001)
    })

    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledWith(
      'The one-off data changes took 30001 ms, longer than the 30 seconds the set-up lock is expected to be held, and it is not renewed: another instance may have started setting up, so every change must be safe to run twice'
    )
  })

  test('does not warn at exactly 30 seconds', async () => {
    const logger = silentLogger()

    await apply([change('2026-01-slow')], { logger, clock: clockOf(0, 30_000) })

    expect(logger.warn).not.toHaveBeenCalled()
  })

  describe('a change that needs the current validators of some collections (BQ7)', () => {
    const needs = (name, collections) => ({
      ...change(name),
      needsCurrentValidatorsOf: collections
    })

    test('is skipped, not recorded, and warned about once, naming it and the collections, when MongoDB refused to update any of them', async () => {
      const needing = needs('2026-01-needing', ['keywords', 'dataServices'])
      const unneeding = change('2026-01-unneeding')
      const logger = silentLogger()

      await apply([needing, unneeding], {
        logger,
        validatorFallbacks: [
          { name: 'dataServices', fallback: 'kept its existing validator' },
          { name: 'organisations', fallback: 'created without its validator' }
        ]
      })

      expect(needing.run).not.toHaveBeenCalled()
      expect(unneeding.run).toHaveBeenCalledTimes(1)
      expect(await recorded()).toEqual([
        { name: '2026-01-unneeding', appliedDateTime: NOW }
      ])
      expect(logger.warn).toHaveBeenCalledTimes(1)
      expect(logger.warn).toHaveBeenCalledWith(
        'Skipped the one-off data change 2026-01-needing: MongoDB refused to update the validators of dataServices, so it will be tried again on a later start'
      )
    })

    test('runs on a later start, once no collection it needs is refused', async () => {
      const needing = needs('2026-01-needing', ['dataServices'])
      await apply([needing], {
        validatorFallbacks: [
          { name: 'dataServices', fallback: 'kept its existing validator' }
        ]
      })

      await apply([needing], { now: LATER })

      expect(needing.run).toHaveBeenCalledTimes(1)
      expect(await recorded()).toEqual([
        { name: '2026-01-needing', appliedDateTime: LATER }
      ])
    })

    test('runs when only collections it does not need were refused', async () => {
      const needing = needs('2026-01-needing', ['keywords'])

      await apply([needing], {
        validatorFallbacks: [
          { name: 'dataServices', fallback: 'kept its existing validator' }
        ]
      })

      expect(needing.run).toHaveBeenCalledTimes(1)
    })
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
