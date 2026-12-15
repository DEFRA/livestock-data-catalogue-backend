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

export function changesAnything({ set, unset }) {
  return Object.keys(set).length > 0 || unset.length > 0
}
