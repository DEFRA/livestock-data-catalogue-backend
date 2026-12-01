// What a change does to a record that the API lets users change, such as
// an organisation or a delivery group. Pure functions of values, so they're
// tested without a database.

/**
 * What a change does to a record: the members it gives a new value, and the
 * optional ones it removes. A member sent with the value it already has, or
 * removed when it has none, changes nothing (prototype decision D40). A
 * name that differs only in case is a change: it's a rename.
 * @param {Record<string, unknown>} stored the record as saved
 * @param {Record<string, unknown>} requested each member the request sends:
 *   its new value, or `null` to remove it
 * @param {ReadonlySet<string>} removableMembers the members a change can
 *   remove. Removing any other throws, because it's needed to save
 * @returns {{ set: Record<string, unknown>, unset: string[] }}
 */
export function changesToRecord(stored, requested, removableMembers) {
  const set = {}
  const unset = []

  for (const [member, value] of Object.entries(requested)) {
    if (value === null) {
      if (!removableMembers.has(member)) {
        throw new TypeError(`${member} is needed to save, so can't be removed`)
      }
      if (stored[member] !== undefined) {
        unset.push(member)
      }
      continue
    }

    if (value !== stored[member]) {
      set[member] = value
    }
  }

  return { set, unset }
}

/**
 * Whether a change changes anything.
 * @param {{ set: Record<string, unknown>, unset: string[] }} changes
 * @returns {boolean}
 */
export function changesAnything({ set, unset }) {
  return Object.keys(set).length > 0 || unset.length > 0
}
