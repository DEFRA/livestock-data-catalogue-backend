import {
  assignmentItemChange,
  attributeChange,
  changedMemberNames,
  creationChanges,
  historyEntry,
  isMaterialChange,
  isMaterialMember
} from '#/domain/material-changes.js'

const NOW = new Date('2026-11-25T10:15:00.000Z')
const TODAY = new Date('2026-11-25T00:00:00.000Z')
const USER_ID = '00000000-0000-4000-8000-000000000001'
const PERSON_ID = '00000000-0000-4000-8000-000000000201'
const ORGANISATION_ID = '00000000-0000-4000-8000-000000000101'
const ASSIGNMENT_ID = '00000000-0000-4000-8000-000000000701'

describe('#material changes', () => {
  describe('Q28: what is material', () => {
    test.each([
      'titleName',
      'description',
      'publicationState',
      'lifecycleState',
      'dataAssetType',
      'domain',
      'updateFrequency',
      'accessRightsDescription',
      'provenanceDescription',
      'creator',
      'creationDate',
      'acceptanceDate',
      'modificationDate',
      'validFromDate',
      'informationAsset',
      'categories',
      'keywords',
      'jurisdictions',
      'governanceAssignments',
      'custodians',
      'distributions'
    ])('%s is material', (memberName) => {
      expect(isMaterialMember(memberName)).toBe(true)
    })

    test.each([
      'validToDate',
      'coverageStartDate',
      'coverageEndDate',
      'spatialCoverageDescription',
      'versionNumber',
      'lastReviewedDate',
      'lastReviewedBy',
      'nextReviewDate',
      'approvedBy',
      'reviewFrequencyMonthQuantity',
      'deliveryGroup',
      'dataAssetRelationships',
      'metadataDate'
    ])('%s is not material', (memberName) => {
      expect(isMaterialMember(memberName)).toBe(false)
    })

    test('a change that changes a material member or a material list is material', () => {
      expect(
        isMaterialChange({
          attributeChanges: [attributeChange('domain', 'ANIMAL', 'HOLDING')],
          itemChanges: []
        })
      ).toBe(true)
      expect(
        isMaterialChange({
          attributeChanges: [],
          itemChanges: [
            { memberName: 'distributions', changeKindCode: 'ADDED' }
          ]
        })
      ).toBe(true)
    })

    test('a change to the review details and relationships only is not material', () => {
      expect(
        isMaterialChange({
          attributeChanges: [
            attributeChange('reviewFrequencyMonthQuantity', 12, 6)
          ],
          itemChanges: [
            { memberName: 'dataAssetRelationships', changeKindCode: 'ADDED' }
          ]
        })
      ).toBe(false)
    })
  })

  describe('A9: change history entries', () => {
    test('keeps the full old and new values, with null for none', () => {
      const longText = 'x'.repeat(2000)

      expect(attributeChange('description', undefined, longText)).toEqual({
        attributeName: 'description',
        previousValue: null,
        newValue: longText
      })
      expect(attributeChange('validToDate', TODAY, undefined)).toEqual({
        attributeName: 'validToDate',
        previousValue: TODAY,
        newValue: null
      })
    })

    test('S05: a new data asset’s entry records its title, description, organisation and its first Data Steward', () => {
      const changes = creationChanges({
        titleName: 'Example Animal Movements',
        description: 'Example movements between holdings',
        organisationId: ORGANISATION_ID,
        governanceAssignments: [
          {
            id: ASSIGNMENT_ID,
            personId: PERSON_ID,
            governanceRoleCode: 'DATA_STEWARD',
            effectiveFromDate: TODAY
          }
        ]
      })

      expect(changes).toEqual({
        attributeChanges: [
          {
            attributeName: 'titleName',
            previousValue: null,
            newValue: 'Example Animal Movements'
          },
          {
            attributeName: 'description',
            previousValue: null,
            newValue: 'Example movements between holdings'
          },
          {
            attributeName: 'organisation',
            previousValue: null,
            newValue: ORGANISATION_ID
          }
        ],
        itemChanges: [
          {
            memberName: 'governanceAssignments',
            changeKindCode: 'ADDED',
            itemId: ASSIGNMENT_ID,
            personId: PERSON_ID,
            governanceRoleCode: 'DATA_STEWARD',
            effectiveFromDate: TODAY
          }
        ]
      })
    })

    test('holds an ended assignment’s end date, and never a person’s name', () => {
      const ended = assignmentItemChange('CHANGED', {
        id: ASSIGNMENT_ID,
        personId: PERSON_ID,
        governanceRoleCode: 'DATA_OWNER',
        effectiveFromDate: TODAY,
        effectiveToDate: TODAY,
        name: 'Example Person'
      })

      expect(ended.effectiveToDate).toBe(TODAY)
      expect(ended).not.toHaveProperty('name')
    })

    test('records who made the change, the role they acted in and when', () => {
      const changes = { attributeChanges: [], itemChanges: [] }

      expect(
        historyEntry({
          changeTypeCode: 'CREATED',
          madeBy: { userId: USER_ID, roleCode: 'DATA_STEWARD' },
          now: NOW,
          changes
        })
      ).toEqual({
        changeTypeCode: 'CREATED',
        madeByRoleCode: 'DATA_STEWARD',
        attributeChanges: [],
        itemChanges: [],
        systemCreatedDateTime: NOW,
        systemCreatedByUserId: USER_ID
      })
    })

    test('names each changed member once, for the audit event', () => {
      expect(
        changedMemberNames({
          attributeChanges: [
            attributeChange('titleName', null, 'A'),
            attributeChange('description', null, 'B')
          ],
          itemChanges: [
            { memberName: 'keywords', changeKindCode: 'ADDED' },
            { memberName: 'keywords', changeKindCode: 'REMOVED' }
          ]
        })
      ).toEqual(['titleName', 'description', 'keywords'])
    })
  })
})
