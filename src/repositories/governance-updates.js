import { ASSIGNMENTS, CUSTODIANS } from '#/domain/governance.js'
import {
  itemsUpdate,
  saveDataAssetUpdate
} from '#/repositories/data-asset-updates.js'
import { idFromText, idToText, newId } from '#/repositories/ids.js'

const PUSH = '$push'
const SET = '$set'

function isDate(value) {
  return value instanceof Date && !Number.isNaN(value.getTime())
}

function storedPeriod({ effectiveFromDate, effectiveToDate, withdrawnFlag }) {
  if (
    !isDate(effectiveFromDate) ||
    !(effectiveToDate === undefined || isDate(effectiveToDate)) ||
    !['undefined', 'boolean'].includes(typeof withdrawnFlag)
  ) {
    throw new TypeError("A period's dates are dates, and its withdrawal a flag")
  }

  return {
    effectiveFromDate,
    ...(effectiveToDate && { effectiveToDate }),
    ...(withdrawnFlag === true && { withdrawnFlag })
  }
}

export function toStoredAssignment({
  id,
  personId,
  governanceRoleCode,
  ...period
}) {
  if (typeof governanceRoleCode !== 'string') {
    throw new TypeError("An assignment's governance role is a code")
  }

  return {
    _id: idFromText(id),
    personId: idFromText(personId),
    governanceRoleCode,
    ...storedPeriod(period)
  }
}

export function toStoredCustodian({ id, organisationId, ...period }) {
  return {
    _id: idFromText(id),
    organisationId: idFromText(organisationId),
    ...storedPeriod(period)
  }
}

export function newGovernanceItemId() {
  return idToText(newId())
}

function writeItems(database, { operator, member, stored }, change) {
  const { today, returnedToDraft, ...saved } = change
  return saveDataAssetUpdate(database, {
    ...saved,
    update: itemsUpdate(
      { [operator]: { [member]: stored } },
      { today, returnedToDraft }
    )
  })
}

export function addGovernanceAssignment(database, { assignment, ...change }) {
  return writeItems(
    database,
    {
      operator: PUSH,
      member: ASSIGNMENTS,
      stored: toStoredAssignment(assignment)
    },
    change
  )
}

export function saveGovernanceAssignments(
  database,
  { assignments, ...change }
) {
  return writeItems(
    database,
    {
      operator: SET,
      member: ASSIGNMENTS,
      stored: assignments.map(toStoredAssignment)
    },
    change
  )
}

export function addCustodian(database, { custodian, ...change }) {
  return writeItems(
    database,
    {
      operator: PUSH,
      member: CUSTODIANS,
      stored: toStoredCustodian(custodian)
    },
    change
  )
}

export function saveCustodians(database, { custodians, ...change }) {
  return writeItems(
    database,
    {
      operator: SET,
      member: CUSTODIANS,
      stored: custodians.map(toStoredCustodian)
    },
    change
  )
}
