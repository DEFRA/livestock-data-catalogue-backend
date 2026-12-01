/**
 * A list of values that nothing can change while the service runs: the list
 * and each value in it are frozen.
 * @template T
 * @param {T[]} values
 * @returns {ReadonlyArray<Readonly<T>>}
 */
export function frozenList(values) {
  return Object.freeze(values.map((value) => Object.freeze({ ...value })))
}

/**
 * The codes in a list of values, in order.
 * @param {ReadonlyArray<{ code: string }>} values
 * @returns {string[]}
 */
export function codesOf(values) {
  return values.map(({ code }) => code)
}
