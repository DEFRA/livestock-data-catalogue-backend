import {
  governanceRoles,
  publicationStates
} from '#/reference-data/internal-codes.js'

export const INITIAL_REVIEW_FREQUENCY_MONTHS = 12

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
