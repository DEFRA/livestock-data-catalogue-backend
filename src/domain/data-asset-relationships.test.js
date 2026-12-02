import { isMaterialMember } from '#/domain/material-changes.js'
import {
  relationshipChangeEffect,
  relationshipHistoryChanges,
  relationshipProblem,
  relationshipTargetKind
} from '#/domain/data-asset-relationships.js'

vi.mock('#/domain/material-changes.js', async (importOriginal) => {
  const original = await importOriginal()
  return { ...original, isMaterialMember: vi.fn(original.isMaterialMember) }
})

const OWN = 'DA11111'

function relationship(targetResourceIdentifier, relationshipTypeCode) {
  return { targetResourceIdentifier, relationshipTypeCode }
}

describe('#relationshipTargetKind (S16, Q9, BQ20)', () => {
  test.each([
    ['DA11112', 'DATA_ASSET'],
    [OWN, 'ITSELF'],
    ['https://example.org/keeper-reports', 'EXTERNAL'],
    ['https://www.example.gov.uk:8443/a?b=c#d', 'EXTERNAL'],
    ['http://example.org/keeper-reports', 'INVALID'],
    ['ftp://files.example.gov.uk/data.csv', 'INVALID'],
    ['javascript:alert(1)', 'INVALID'],
    ['https://user@example.org', 'INVALID'],
    ['https://example.org/a b', 'INVALID'],
    ['da11112', 'INVALID'],
    ['DA1111I', 'INVALID'],
    ['Example keeper reports', 'INVALID']
  ])('%j is %s', (target, kind) => {
    expect(relationshipTargetKind(target, OWN)).toBe(kind)
  })
})

describe('#relationshipProblem', () => {
  test('a new target and type can be added', () => {
    expect(
      relationshipProblem(
        { relationships: [relationship('DA11112', 'DERIVED_FROM')] },
        relationship('DA11112', 'RELATED_TO')
      )
    ).toBeNull()
    expect(
      relationshipProblem({}, relationship('DA11112', 'RELATED_TO'))
    ).toBeNull()
  })

  test('S16: The same relationship cannot be recorded twice', () => {
    expect(
      relationshipProblem(
        { relationships: [relationship('DA11112', 'DERIVED_FROM')] },
        relationship('DA11112', 'DERIVED_FROM')
      )
    ).toBe('RELATIONSHIP_ALREADY_RECORDED')
  })

  test('A8: a data asset holds at most 100 relationships', () => {
    const full = Array.from({ length: 100 }, (_, index) =>
      relationship(`https://example.org/${index}`, 'RELATED_TO')
    )

    expect(
      relationshipProblem(
        { relationships: full.slice(1) },
        relationship('DA11112', 'RELATED_TO')
      )
    ).toBeNull()
    expect(
      relationshipProblem(
        { relationships: full },
        relationship('DA11112', 'RELATED_TO')
      )
    ).toBe('LIST_FULL')
  })
})

describe('#relationshipChangeEffect (rules, section 4)', () => {
  test('relationships aren’t material, so a published data asset stays published', () => {
    expect(
      relationshipChangeEffect({ publicationStateCode: 'PUBLISHED' })
    ).toEqual({ material: false, returnedToDraft: false })
    expect(isMaterialMember).toHaveBeenCalledWith('dataAssetRelationships')
  })

  test('follows the one definition of a material change: if relationships were material, a published data asset would go back to Draft', () => {
    vi.mocked(isMaterialMember).mockReturnValue(true)

    expect(
      relationshipChangeEffect({ publicationStateCode: 'PUBLISHED' })
    ).toEqual({ material: true, returnedToDraft: true })
    expect(
      relationshipChangeEffect({ publicationStateCode: 'DEPRECATED' })
    ).toEqual({ material: true, returnedToDraft: false })
  })
})

test('#relationshipHistoryChanges records a relationship by its ID, target and type', () => {
  expect(
    relationshipHistoryChanges('ADDED', {
      id: '00000000-0000-4000-8000-000000000901',
      targetResourceIdentifier: 'DA11112',
      relationshipTypeCode: 'REPLACES',
      description: 'Not recorded'
    })
  ).toEqual({
    attributeChanges: [],
    itemChanges: [
      {
        memberName: 'dataAssetRelationships',
        changeKindCode: 'ADDED',
        itemId: '00000000-0000-4000-8000-000000000901',
        targetResourceIdentifier: 'DA11112',
        relationshipTypeCode: 'REPLACES'
      }
    ]
  })
})
