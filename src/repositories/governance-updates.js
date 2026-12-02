import { ASSIGNMENTS, CUSTODIANS } from '#/domain/governance.js'
import {
  itemsUpdate,
  saveDataAssetUpdate
} from '#/repositories/data-asset-updates.js'
import { idFromText, idToText, newId } from '#/repositories/ids.js'

// Changes to a data asset's governance assignments and Data Custodians
// (S17; data model, sections 3.1.2 and 3.1.3): each is a change to the
// data asset, saved only if it's still at the revision the user last read
// (BD7), with its Metadata Date, what it does to its publication state and
// its change history entries, all or none where MongoDB runs
// transactions. Nothing is ever removed: an item is ended, or withdrawn
// (CAT-NFR-026, BQ13).

const PUSH = '$push'
const SET = '$set'

function isDate(value) {
  return value instanceof Date && !Number.isNaN(value.getTime())
}

// A period's dates and withdrawal, checked here too, so only an item's own
// values can reach the database. A period with no end date has none: the
// database's validator never lets an end date be null
function storedPeriod({ effectiveFromDate, effectiveToDate, withdrawnFlag }) {
  if (
    !isDate(effectiveFromDate) ||
    !(effectiveToDate === undefined || isDate(effectiveToDate)) ||
    !['undefined', 'boolean'].includes(typeof withdrawnFlag)
  ) {
    throw new TypeError("A period's dates are dates, and its withdrawal a flag")
  }

  // Only a withdrawn item holds the flag (BQ13)
  return {
    effectiveFromDate,
    ...(effectiveToDate && { effectiveToDate }),
    ...(withdrawnFlag === true && { withdrawnFlag })
  }
}

/**
 * A governance assignment as it's stored, from how the routes and rules
 * use it: its `id` as its `_id` and the person's as BSON UUIDs, which
 * throws a TypeError for anything but an internal ID, as text.
 * @param {{ id: string, personId: string, governanceRoleCode: string, effectiveFromDate: Date, effectiveToDate?: Date, withdrawnFlag?: true }} assignment
 * @returns {object}
 */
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

/**
 * A Data Custodian as it's stored: its `id` as its `_id` and the
 * organisation's as BSON UUIDs.
 * @param {{ id: string, organisationId: string, effectiveFromDate: Date, effectiveToDate?: Date, withdrawnFlag?: true }} custodian
 * @returns {object}
 */
export function toStoredCustodian({ id, organisationId, ...period }) {
  return {
    _id: idFromText(id),
    organisationId: idFromText(organisationId),
    ...storedPeriod(period)
  }
}

/**
 * A new assignment's or custodianship's internal ID, as text, made before
 * it's saved, so its change history entry can name it.
 * @returns {string}
 */
export function newGovernanceItemId() {
  return idToText(newId())
}

// Adds one item (`$push`), or writes the whole list (`$set`): the revision
// guard means the list the caller changed is the one stored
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

/**
 * Adds a governance assignment to a data asset (S17), only if it's still
 * at the revision the user last read, and sets its Metadata Date and, with
 * its change history entries, what the change does to its publication
 * state. The caller checks the rules first.
 * @param {{ db: import('mongodb').Db, client: import('mongodb').MongoClient, transactionsSupported: boolean, logger: object }} database
 * @param {object} change
 * @param {string} change.id the data asset's internal ID, as text
 * @param {number} change.revision the revision the user last read
 * @param {object} change.assignment with its new internal ID, from
 *   `newGovernanceItemId`
 * @param {Date} change.today its new Metadata Date
 * @param {boolean} change.returnedToDraft whether the change sends it back
 *   to Draft
 * @param {object[]} change.entries its change history entries
 * @param {string} change.userId the user's Entra Object ID
 * @param {Date} change.now
 * @returns {Promise<{ outcome: string, dataAsset?: object }>}
 */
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

/**
 * Saves a data asset's governance assignments after some changed: one
 * ended, re-dated or withdrawn, or the Data Owner changed in one step
 * (D39), only if it's still at the revision the user last read, as
 * `addGovernanceAssignment` saves one.
 * @param {{ db: import('mongodb').Db, client: import('mongodb').MongoClient, transactionsSupported: boolean, logger: object }} database
 * @param {object} change as `addGovernanceAssignment` takes it, with
 * @param {object[]} change.assignments every assignment, as changed,
 *   instead of `assignment`
 * @returns {Promise<{ outcome: string, dataAsset?: object }>}
 */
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

/**
 * Adds a Data Custodian to a data asset (S17), as
 * `addGovernanceAssignment` adds an assignment.
 * @param {{ db: import('mongodb').Db, client: import('mongodb').MongoClient, transactionsSupported: boolean, logger: object }} database
 * @param {object} change as `addGovernanceAssignment` takes it, with
 * @param {object} change.custodian instead of `assignment`
 * @returns {Promise<{ outcome: string, dataAsset?: object }>}
 */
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

/**
 * Saves a data asset's Data Custodians after one was ended, re-dated or
 * withdrawn, as `saveGovernanceAssignments` saves assignments.
 * @param {{ db: import('mongodb').Db, client: import('mongodb').MongoClient, transactionsSupported: boolean, logger: object }} database
 * @param {object} change as `addGovernanceAssignment` takes it, with
 * @param {object[]} change.custodians every custodian, as changed
 * @returns {Promise<{ outcome: string, dataAsset?: object }>}
 */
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
