import { inOrder } from '#/common/helpers/in-order.js'

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

describe('#inOrder', () => {
  test('gives the results of each step, in the order of the items', async () => {
    await expect(
      inOrder([1, 2, 3], async (item) => item * 10)
    ).resolves.toEqual([10, 20, 30])
  })

  test('gives an empty list for no items, without calling the step', async () => {
    const step = vi.fn()

    await expect(inOrder([], step)).resolves.toEqual([])
    expect(step).not.toHaveBeenCalled()
  })

  test('starts each step only when the one before it has finished, even when an earlier one is slower', async () => {
    const events = []

    await inOrder([30, 1, 10], async (delay) => {
      events.push(`start ${delay}`)
      await wait(delay)
      events.push(`end ${delay}`)
    })

    expect(events).toEqual([
      'start 30',
      'end 30',
      'start 1',
      'end 1',
      'start 10',
      'end 10'
    ])
  })

  test('stops at the first step that fails, rejecting with its error and running no later step', async () => {
    const failure = new Error('Example failure')
    const step = vi.fn(async (item) => {
      if (item === 2) {
        throw failure
      }
      return item
    })

    await expect(inOrder([1, 2, 3], step)).rejects.toBe(failure)

    expect(step.mock.calls.flat()).toEqual([1, 2])
  })

  test('does not change the items it is given', async () => {
    const items = Object.freeze([1, 2])

    await expect(inOrder(items, async (item) => item)).resolves.toEqual([1, 2])
  })
})
