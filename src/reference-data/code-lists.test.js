import { CODE_PATTERN } from '#/common/constants/patterns.js'
import {
  relationshipTypes,
  securityClassifications,
  updateFrequencies
} from '#/reference-data/code-lists.js'
import { codesOf } from '#/reference-data/frozen-list.js'

describe('#code lists held in code', () => {
  test('lists the 8 update frequencies S12 proposes', () => {
    expect(updateFrequencies).toEqual([
      { code: 'REAL_TIME', name: 'Real time' },
      { code: 'DAILY', name: 'Daily' },
      { code: 'WEEKLY', name: 'Weekly' },
      { code: 'MONTHLY', name: 'Monthly' },
      { code: 'QUARTERLY', name: 'Quarterly' },
      { code: 'ANNUALLY', name: 'Annually' },
      { code: 'IRREGULAR', name: 'Irregular' },
      { code: 'NOT_UPDATED', name: 'Not updated' }
    ])
  })

  test('lists the 5 relationship types from S16, each with its meaning', () => {
    expect(relationshipTypes).toEqual([
      {
        code: 'DERIVED_FROM',
        name: 'Derived from',
        description: 'The Data Asset is derived from the target'
      },
      {
        code: 'RELATED_TO',
        name: 'Related to',
        description: 'The Data Asset is related to the target'
      },
      {
        code: 'REFERENCED_BY',
        name: 'Referenced by',
        description: 'The Data Asset is referenced by the target'
      },
      {
        code: 'REPLACES',
        name: 'Replaces',
        description: 'The Data Asset replaces the target'
      },
      {
        code: 'REPLACED_BY',
        name: 'Replaced by',
        description: 'The Data Asset is replaced by the target'
      }
    ])
  })

  test('lists the 4 security classifications from S25, including OFFICIAL-SENSITIVE', () => {
    expect(securityClassifications).toEqual([
      { code: 'OFFICIAL', name: 'OFFICIAL' },
      { code: 'OFFICIAL_SENSITIVE', name: 'OFFICIAL-SENSITIVE' },
      { code: 'SECRET', name: 'SECRET' },
      { code: 'TOP_SECRET', name: 'TOP SECRET' }
    ])
  })

  test.each([
    ['update frequency', updateFrequencies],
    ['relationship type', relationshipTypes],
    ['security classification', securityClassifications]
  ])('gives every %s a code that follows the code pattern', (_name, list) => {
    for (const code of codesOf(list)) {
      expect(code).toMatch(CODE_PATTERN)
    }
  })

  test('cannot be changed while the service runs, so only a new release changes a code list', () => {
    expect(Object.isFrozen(updateFrequencies)).toBe(true)
    expect(Object.isFrozen(relationshipTypes[0])).toBe(true)
    expect(() => {
      securityClassifications[0].name = 'CHANGED'
    }).toThrow(TypeError)
  })
})
