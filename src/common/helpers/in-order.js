/**
 * Runs an async step on each item, one at a time, in the order of the items,
 * and gives each step's result in the same order. A step starts only when
 * the one before it has finished, and a step that fails stops the rest and
 * rejects with its error. It's written as a chain of promises, not a loop,
 * so no `await` sits in a loop (Sonar S9382) and nothing awaits a list that
 * isn't async (S4123).
 *
 * Use it where order matters, such as a parent that must exist before its
 * children, or identifiers issued one after another. Where steps don't
 * depend on each other, `Promise.all` runs them together.
 * @template T, R
 * @param {ReadonlyArray<T>} items
 * @param {(item: T) => Promise<R>} step
 * @returns {Promise<R[]>}
 */
export function inOrder(items, step) {
  return items.reduce(
    (previous, item) =>
      previous.then(async (results) => [...results, await step(item)]),
    Promise.resolve([])
  )
}
