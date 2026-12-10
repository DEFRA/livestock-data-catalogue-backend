import {
  governanceRoles,
  publicationStates
} from '#/reference-data/internal-codes.js'

// What a new data asset starts with (S05, S06, S11, Q36, Q39; rules,
// section 5.4).

/** A new data asset is reviewed every 12 months, until a steward changes it. */
export const INITIAL_REVIEW_FREQUENCY_MONTHS = 12

/**
 * A new data asset's fields: the title, description and owning
 * organisation it was created with, in Draft, reviewed every 12 months,
 * with today's Metadata Date, and the data steward who created it as its
 * first Data Steward from today, with no end date. With no steward, such as
 * a starting record the service adds itself, it has no governance
 * assignments. Its identifier and IDs are added when it's saved.
 * @param {object} draft
 * @param {string} draft.titleName
 * @param {string} draft.description
 * @param {string} draft.organisationId the owning organisation's internal ID
 * @param {string} [draft.stewardPersonId] the creator's registered person's
 *   internal ID
 * @param {Date} draft.today the date in London
 * @returns {object}
 */
export function newDataAsset({
  titleName,
  description,
  organisationId,
  stewardPersonId,
  today
}) {
  return {
    titleName,
    description,
    organisationId,
    publicationStateCode: publicationStates.draft,
    metadataDate: today,
    reviewFrequencyMonthQuantity: INITIAL_REVIEW_FREQUENCY_MONTHS,
    governanceAssignments:
      stewardPersonId === undefined
        ? []
        : [
            {
              personId: stewardPersonId,
              governanceRoleCode: governanceRoles.dataSteward,
              effectiveFromDate: today
            }
          ]
  }
}
