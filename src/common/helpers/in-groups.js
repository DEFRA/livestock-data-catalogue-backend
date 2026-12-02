/**
 * The items in groups of at most `size`, in order, such as IDs to read a
 * few at a time.
 * @template T
 * @param {T[]} items
 * @param {number} size
 * @returns {T[][]}
 */
export function inGroups(items, size) {
  const groups = []
  for (let start = 0; start < items.length; start += size) {
    groups.push(items.slice(start, start + size))
  }
  return groups
}
