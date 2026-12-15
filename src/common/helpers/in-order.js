export function inOrder(items, step) {
  return items.reduce(
    (previous, item) =>
      previous.then(async (results) => [...results, await step(item)]),
    Promise.resolve([])
  )
}
