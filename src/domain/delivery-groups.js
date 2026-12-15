import { changesToRecord } from '#/domain/changes.js'

const REMOVABLE_MEMBERS = new Set(['description'])

export function isRemovableMember(member) {
  return REMOVABLE_MEMBERS.has(member)
}

export function changesToDeliveryGroup(stored, requested) {
  return changesToRecord(stored, requested, REMOVABLE_MEMBERS)
}
