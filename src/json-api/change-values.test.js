import {
  NAME_NOT_AVAILABLE,
  namesNeededBy,
  shownChange
} from '#/json-api/change-values.js'

const day = (text) => new Date(`${text}T00:00:00.000Z`)
const USER_ID = '00000000-0000-4000-8000-0000000000e1'
const PERSON_ID = '00000000-0000-4000-8000-0000000000e2'
const ORGANISATION_ID = '00000000-0000-4000-8000-0000000000e3'
const SERVICE_ID = '00000000-0000-4000-8000-0000000000e4'

// Names as the history route would read them, in a made-up catalogue
const NAMES = Object.freeze({
  reference: (listName, code) =>
    ({
      'publicationStates/DRAFT': 'Draft',
      'publicationStates/PUBLISHED': 'Published',
      'domains/ANIMAL': 'Animal',
      'updateFrequencies/DAILY': 'Daily',
      'categories/MOVEMENT': 'Movement',
      'jurisdictions/GB-ENG': 'England',
      'dataAssetGovernanceRoles/DATA_STEWARD': 'Data Steward',
      'relationshipTypes/REPLACED_BY': 'Replaced by',
      'licences/OGL': 'Open Government Licence'
    })[`${listName}/${code}`] ?? code,
  record: (collectionName, id) =>
    ({
      [`organisations/${ORGANISATION_ID}`]: 'Example Agency',
      [`dataServices/${SERVICE_ID}`]: 'Example Service'
    })[`${collectionName}/${id}`] ?? NAME_NOT_AVAILABLE,
  person: (id) => (id === PERSON_ID ? 'Example Steward' : NAME_NOT_AVAILABLE),
  user: (id) =>
    id === USER_ID
      ? { name: 'Example Administrator', status: 'found' }
      : { name: null, status: 'notFound' }
})

function entry(fields) {
  return {
    attributeChanges: [],
    itemChanges: [],
    systemCreatedByUserId: USER_ID,
    ...fields
  }
}

describe('#change history values (A9)', () => {
  test('codes, internal IDs and dates are shown as names and YYYY-MM-DD', () => {
    const shown = shownChange(
      entry({
        attributeChanges: [
          {
            attributeName: 'publicationState',
            previousValue: 'DRAFT',
            newValue: 'PUBLISHED'
          },
          {
            attributeName: 'domain',
            previousValue: null,
            newValue: 'ANIMAL'
          },
          {
            attributeName: 'updateFrequency',
            previousValue: 'DAILY',
            newValue: null
          },
          {
            attributeName: 'organisation',
            previousValue: null,
            newValue: ORGANISATION_ID
          },
          {
            attributeName: 'creator',
            previousValue: PERSON_ID,
            newValue: '00000000-0000-4000-8000-0000000000ff'
          },
          {
            attributeName: 'acceptanceDate',
            previousValue: null,
            newValue: day('2026-12-02')
          },
          {
            attributeName: 'titleName',
            previousValue: 'Example old title',
            newValue: 'Example new title'
          }
        ]
      }),
      NAMES
    )

    expect(shown.attributeChanges).toEqual([
      {
        attributeName: 'publicationState',
        previousValue: 'Draft',
        newValue: 'Published'
      },
      { attributeName: 'domain', previousValue: null, newValue: 'Animal' },
      {
        attributeName: 'updateFrequency',
        previousValue: 'Daily',
        newValue: null
      },
      {
        attributeName: 'organisation',
        previousValue: null,
        newValue: 'Example Agency'
      },
      {
        attributeName: 'creator',
        previousValue: 'Example Steward',
        newValue: NAME_NOT_AVAILABLE
      },
      {
        attributeName: 'acceptanceDate',
        previousValue: null,
        newValue: '2026-12-02'
      },
      {
        attributeName: 'titleName',
        previousValue: 'Example old title',
        newValue: 'Example new title'
      }
    ])
    expect(shown.madeBy).toEqual({
      name: 'Example Administrator',
      status: 'found'
    })
  })

  test('each list item is named as the history page shows it', () => {
    const { itemChanges } = shownChange(
      entry({
        itemChanges: [
          {
            memberName: 'categories',
            changeKindCode: 'ADDED',
            code: 'MOVEMENT'
          },
          {
            memberName: 'jurisdictions',
            changeKindCode: 'REMOVED',
            code: 'GB-ENG'
          },
          {
            memberName: 'keywords',
            changeKindCode: 'ADDED',
            itemId: 'k',
            itemName: 'cattle'
          },
          { memberName: 'keywords', changeKindCode: 'REMOVED', itemId: 'k2' },
          {
            memberName: 'governanceAssignments',
            changeKindCode: 'ADDED',
            itemId: 'a',
            personId: PERSON_ID,
            governanceRoleCode: 'DATA_STEWARD',
            effectiveFromDate: day('2026-01-01')
          },
          {
            memberName: 'custodians',
            changeKindCode: 'CHANGED',
            itemId: 'c',
            organisationId: ORGANISATION_ID,
            effectiveFromDate: day('2026-01-01'),
            effectiveToDate: day('2026-03-31'),
            attributeChanges: [
              {
                attributeName: 'effectiveToDate',
                previousValue: null,
                newValue: day('2026-03-31')
              }
            ]
          },
          {
            memberName: 'dataAssetRelationships',
            changeKindCode: 'ADDED',
            itemId: 'r',
            targetResourceIdentifier: 'DA11112',
            relationshipTypeCode: 'REPLACED_BY'
          },
          {
            memberName: 'distributions',
            changeKindCode: 'CHANGED',
            itemId: 'd',
            itemName: 'Example API',
            attributeChanges: [
              {
                attributeName: 'licence',
                previousValue: null,
                newValue: 'OGL'
              },
              {
                attributeName: 'dataService',
                previousValue: null,
                newValue: SERVICE_ID
              },
              {
                attributeName: 'byteSizeQuantity',
                previousValue: 10,
                newValue: 20
              }
            ]
          },
          { memberName: 'somethingNew', changeKindCode: 'ADDED' }
        ]
      }),
      NAMES
    )

    expect(itemChanges).toEqual([
      {
        memberName: 'categories',
        changeKindCode: 'ADDED',
        itemName: 'Movement'
      },
      {
        memberName: 'jurisdictions',
        changeKindCode: 'REMOVED',
        itemName: 'England'
      },
      { memberName: 'keywords', changeKindCode: 'ADDED', itemName: 'cattle' },
      {
        memberName: 'keywords',
        changeKindCode: 'REMOVED',
        itemName: NAME_NOT_AVAILABLE
      },
      {
        memberName: 'governanceAssignments',
        changeKindCode: 'ADDED',
        itemName: 'Data Steward Example Steward, from 2026-01-01'
      },
      {
        memberName: 'custodians',
        changeKindCode: 'CHANGED',
        itemName:
          'Data Custodian Example Agency, from 2026-01-01 to 2026-03-31',
        attributeChanges: [
          {
            attributeName: 'effectiveToDate',
            previousValue: null,
            newValue: '2026-03-31'
          }
        ]
      },
      {
        memberName: 'dataAssetRelationships',
        changeKindCode: 'ADDED',
        itemName: 'Replaced by DA11112'
      },
      {
        memberName: 'distributions',
        changeKindCode: 'CHANGED',
        itemName: 'Example API',
        attributeChanges: [
          {
            attributeName: 'licence',
            previousValue: null,
            newValue: 'Open Government Licence'
          },
          {
            attributeName: 'dataService',
            previousValue: null,
            newValue: 'Example Service'
          },
          { attributeName: 'byteSizeQuantity', previousValue: 10, newValue: 20 }
        ]
      },
      {
        memberName: 'somethingNew',
        changeKindCode: 'ADDED',
        itemName: NAME_NOT_AVAILABLE
      }
    ])
  })

  test('LDATSPR-68: a change the service made itself, as SYSTEM, has no name and is not applicable, and is never looked up', () => {
    const user = vi.fn(NAMES.user)
    const systemEntry = entry({
      madeByRoleCode: 'SYSTEM',
      // Even an ID that looks like a user's is never looked up
      systemCreatedByUserId: USER_ID
    })

    expect(shownChange(systemEntry, { ...NAMES, user }).madeBy).toEqual({
      name: null,
      status: 'notApplicable'
    })
    expect(user).not.toHaveBeenCalled()
    expect(namesNeededBy([systemEntry]).entraObjectIds).toEqual(new Set())
  })

  test('a change a user made is still looked up, whatever role they acted in', () => {
    const user = vi.fn(NAMES.user)

    expect(
      shownChange(entry({ madeByRoleCode: 'DATA_STEWARD' }), {
        ...NAMES,
        user
      }).madeBy
    ).toEqual({ name: 'Example Administrator', status: 'found' })
    expect(user).toHaveBeenCalledWith(USER_ID)
  })

  test('the names a page needs are exactly those showing it asks for', () => {
    const needs = namesNeededBy([
      entry({
        attributeChanges: [
          {
            attributeName: 'publicationState',
            previousValue: 'DRAFT',
            newValue: 'PUBLISHED'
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
            personId: PERSON_ID,
            governanceRoleCode: 'DATA_STEWARD',
            effectiveFromDate: day('2026-01-01')
          }
        ]
      }),
      entry({ systemCreatedByUserId: 'system' })
    ])

    expect(needs).toEqual({
      references: new Map([
        ['publicationStates', new Set(['DRAFT', 'PUBLISHED'])],
        ['dataAssetGovernanceRoles', new Set(['DATA_STEWARD'])]
      ]),
      records: new Map([['organisations', new Set([ORGANISATION_ID])]]),
      personIds: new Set([PERSON_ID]),
      entraObjectIds: new Set([USER_ID, 'system'])
    })
  })
})
