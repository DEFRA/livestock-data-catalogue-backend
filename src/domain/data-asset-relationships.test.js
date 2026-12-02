import {
  RELATIONSHIP_CHANGE_RETURNS_TO_DRAFT,
  relationshipProblem,
  relationshipTargetKind
} from '#/domain/data-asset-relationships.js'
import { isMaterialMember } from '#/domain/material-changes.js'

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

test('relationships aren’t material, so they never send a data asset back to Draft (rules, section 4)', () => {
  expect(isMaterialMember('dataAssetRelationships')).toBe(false)
  expect(RELATIONSHIP_CHANGE_RETURNS_TO_DRAFT).toBe(false)
})
