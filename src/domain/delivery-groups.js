import { changesToRecord } from '#/domain/changes.js'

// The rules for delivery groups (S04). Pure functions of values, so they're
// tested without a database.

// The members a change can remove. The name is needed to save, and the
// organisation never changes, so neither can be removed
const REMOVABLE_MEMBERS = new Set(['description'])

/**
 * Whether a change can remove this member of a delivery group.
 * @param {string} member
 * @returns {boolean}
 */
export function isRemovableMember(member) {
  return REMOVABLE_MEMBERS.has(member)
}

/**
 * What a change does to a delivery group: the members it gives a new value,
 * and the description, if it removes it (`changesToRecord`). Removing its
 * name throws, because it's needed to save.
 * @param {Record<string, unknown>} stored the delivery group as saved
 * @param {Record<string, unknown>} requested each member the request sends:
 *   its new value, or `null` to remove it
 * @returns {{ set: Record<string, unknown>, unset: string[] }}
 */
export function changesToDeliveryGroup(stored, requested) {
  return changesToRecord(stored, requested, REMOVABLE_MEMBERS)
}
