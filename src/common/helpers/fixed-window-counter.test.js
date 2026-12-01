import { createFixedWindowCounter } from './fixed-window-counter.js'

const ONE_MINUTE = 60_000
// 30 seconds into a minute
const START = Date.UTC(2026, 11, 1, 12, 0, 30)

function counterAt(clock, maxKeys = 100) {
  return createFixedWindowCounter({
    windowMilliseconds: ONE_MINUTE,
    maxKeys,
    now: () => clock.time
  })
}

describe('#createFixedWindowCounter', () => {
  test('allows hits up to the limit and refuses the next, until the minute ends', () => {
    const clock = { time: START }
    const counter = counterAt(clock)

    expect(counter.hit('user-1', 2).allowed).toBe(true)
    expect(counter.hit('user-1', 2).allowed).toBe(true)
    expect(counter.hit('user-1', 2)).toEqual({
      allowed: false,
      retryAfterSeconds: 30
    })
  })

  test('starts counting again in the next minute', () => {
    const clock = { time: START }
    const counter = counterAt(clock)
    counter.hit('user-1', 1)
    counter.hit('user-1', 1)

    clock.time = START + 30_000

    expect(counter.hit('user-1', 1).allowed).toBe(true)
  })

  test('counts each key separately', () => {
    const counter = counterAt({ time: START })
    counter.hit('user-1', 1)

    expect(counter.hit('user-2', 1).allowed).toBe(true)
  })

  test('asks for a wait of at least 1 second at the very end of a minute', () => {
    const clock = { time: START + 29_999 }
    const counter = counterAt(clock)
    counter.hit('user-1', 0)

    expect(counter.hit('user-1', 0).retryAfterSeconds).toBe(1)
  })

  test('never holds more keys than its maximum, dropping the oldest', () => {
    const counter = counterAt({ time: START }, 3)
    for (const key of ['user-1', 'user-2', 'user-3', 'user-4', 'user-5']) {
      counter.hit(key, 1)
    }

    expect(counter.size).toBe(3)
    expect(counter.hit('user-1', 1).allowed).toBe(true)
    expect(counter.hit('user-5', 1).allowed).toBe(false)
  })

  test('forgets every key when a new minute starts', () => {
    const clock = { time: START }
    const counter = counterAt(clock)
    counter.hit('user-1', 1)
    counter.hit('user-2', 1)

    clock.time = START + ONE_MINUTE
    counter.hit('user-3', 1)

    expect(counter.size).toBe(1)
  })
})
