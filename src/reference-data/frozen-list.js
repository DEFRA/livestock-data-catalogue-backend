export function frozenList(values) {
  return Object.freeze(values.map((value) => Object.freeze({ ...value })))
}

export function codesOf(values) {
  return values.map(({ code }) => code)
}
