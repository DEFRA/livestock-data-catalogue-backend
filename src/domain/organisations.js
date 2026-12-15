import { CODE_PATTERN } from '#/common/constants/patterns.js'
import { changesToRecord } from '#/domain/changes.js'

const REMOVABLE_MEMBERS = new Set([
  'abbreviatedName',
  'description',
  'websiteReference',
  'parentOrganisationId'
])

export function isRemovableMember(member) {
  return REMOVABLE_MEMBERS.has(member)
}

export function changesToOrganisation(stored, requested) {
  return changesToRecord(stored, requested, REMOVABLE_MEMBERS)
}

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

export function unknownOrganisationTypeDetail(code) {
  return CODE_PATTERN.test(code)
    ? `"${code}" is not a recognised Organisation Type`
    : 'The Organisation Type is not recognised'
}
