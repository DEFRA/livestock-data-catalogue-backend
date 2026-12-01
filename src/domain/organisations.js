import { CODE_PATTERN } from '#/common/constants/patterns.js'

// The rules for organisations (S01, S02). Pure functions of values, with
// IDs as text, so they're tested without a database.

// The members a change can remove. The name and the organisation type are
// needed to save, so they can only be replaced
const REMOVABLE_MEMBERS = new Set([
  'abbreviatedName',
  'description',
  'websiteReference',
  'parentOrganisationId'
])

/**
 * Whether a change can remove this member of an organisation.
 * @param {string} member
 * @returns {boolean}
 */
export function isRemovableMember(member) {
  return REMOVABLE_MEMBERS.has(member)
}

/**
 * What a change does to an organisation: the members it gives a new value,
 * and the optional ones it removes. A member sent with the value it already
 * has, or removed when it has none, changes nothing (prototype decision
 * D40). A name that differs only in case is a change: it's a rename.
 * @param {Record<string, unknown>} stored the organisation as saved
 * @param {Record<string, unknown>} requested each member the request sends:
 *   its new value, or `null` to remove it
 * @returns {{ set: Record<string, unknown>, unset: string[] }}
 */
export function changesToOrganisation(stored, requested) {
  const set = {}
  const unset = []

  for (const [member, value] of Object.entries(requested)) {
    if (value === null) {
      if (!isRemovableMember(member)) {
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

/**
 * Whether giving an organisation this parent would make it its own
 * ancestor: "an Organisation cannot be its own ancestor" (S01). It walks up
 * from the new parent until it reaches an organisation with no parent. If
 * it reaches one it has already passed, the hierarchy is already circular,
 * which the service never saves, so the change is refused (fail closed).
 * @param {string} organisationId the organisation being changed
 * @param {string} parentId its new parent
 * @param {Map<string, string | undefined>} parentOf each organisation's
 *   parent, by ID
 * @returns {boolean}
 */
export function wouldBeOwnAncestor(organisationId, parentId, parentOf) {
  const passed = new Set()
  let ancestorId = parentId

  while (ancestorId !== undefined) {
    if (ancestorId === organisationId || passed.has(ancestorId)) {
      return true
    }
    passed.add(ancestorId)
    ancestorId = parentOf.get(ancestorId)
  }

  return false
}

/**
 * What a user is told when an organisation's type isn't in its list, in
 * S02's words, such as `"CHARITY" is not a recognised Organisation Type`.
 * It names the code only when it matches the code pattern (capital
 * letters and digits joined by `_` or `-`), so nothing else a request
 * sends is ever sent back.
 * @param {string} code
 * @returns {string}
 */
export function unknownOrganisationTypeDetail(code) {
  return CODE_PATTERN.test(code)
    ? `"${code}" is not a recognised Organisation Type`
    : 'The Organisation Type is not recognised'
}
