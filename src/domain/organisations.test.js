import { changesAnything } from './changes.js'
import {
  changesToOrganisation,
  isRemovableMember,
  unknownOrganisationTypeDetail,
  wouldBeOwnAncestor
} from './organisations.js'

// Made-up organisations, by obviously fake IDs
const DEPARTMENT = '00000000-0000-4000-8000-00000000000d'
const AGENCY = '00000000-0000-4000-8000-00000000000a'
const DIRECTORATE = '00000000-0000-4000-8000-00000000000b'
const TEAM = '00000000-0000-4000-8000-00000000000c'
const OTHER_DEPARTMENT = '00000000-0000-4000-8000-00000000000e'

const STORED = Object.freeze({
  name: 'Example Agency',
  abbreviatedName: 'EA',
  websiteReference: 'https://www.example.gov.uk',
  parentOrganisationId: DEPARTMENT,
  organisationTypeCode: 'EXECUTIVE_AGENCY'
})

describe('#what a change does to an organisation', () => {
  test('sets each member sent with a new value', () => {
    expect(
      changesToOrganisation(STORED, {
        name: 'Example Animal Agency',
        description: 'A made-up agency',
        organisationTypeCode: 'ARMS_LENGTH_BODY'
      })
    ).toEqual({
      set: {
        name: 'Example Animal Agency',
        description: 'A made-up agency',
        organisationTypeCode: 'ARMS_LENGTH_BODY'
      },
      unset: []
    })
  })

  test('S01: Rename an Organisation, even when only the case changes', () => {
    expect(changesToOrganisation(STORED, { name: 'Example agency' })).toEqual({
      set: { name: 'Example agency' },
      unset: []
    })
  })

  test('removes each optional member sent as null', () => {
    expect(
      changesToOrganisation(STORED, {
        abbreviatedName: null,
        websiteReference: null,
        parentOrganisationId: null
      })
    ).toEqual({
      set: {},
      unset: ['abbreviatedName', 'websiteReference', 'parentOrganisationId']
    })
  })

  test('changes nothing for members sent with the values they have, or removed when they have none', () => {
    const changes = changesToOrganisation(STORED, {
      name: 'Example Agency',
      parentOrganisationId: DEPARTMENT,
      description: null
    })

    expect(changes).toEqual({ set: {}, unset: [] })
    expect(changesAnything(changes)).toBe(false)
  })

  test('says a change that sets or removes a member changes something', () => {
    expect(changesAnything({ set: { name: 'x' }, unset: [] })).toBe(true)
    expect(changesAnything({ set: {}, unset: ['description'] })).toBe(true)
  })

  test.each(['name', 'organisationTypeCode'])(
    'never removes %s, which is needed to save',
    (member) => {
      expect(() => changesToOrganisation(STORED, { [member]: null })).toThrow(
        TypeError
      )
    }
  )
})

describe('#the members a change can remove', () => {
  test.each([
    'abbreviatedName',
    'description',
    'websiteReference',
    'parentOrganisationId'
  ])('can remove %s', (member) => {
    expect(isRemovableMember(member)).toBe(true)
  })

  test.each(['name', 'organisationTypeCode', 'systemRevisionNumber'])(
    'can never remove %s',
    (member) => {
      expect(isRemovableMember(member)).toBe(false)
    }
  )
})

describe('#an organisation cannot be its own ancestor (S01)', () => {
  // Department > Agency > Directorate > Team, and another department
  const parentOf = new Map([
    [DEPARTMENT, undefined],
    [AGENCY, DEPARTMENT],
    [DIRECTORATE, AGENCY],
    [TEAM, DIRECTORATE],
    [OTHER_DEPARTMENT, undefined]
  ])

  test('S01: Reject a circular hierarchy: an organisation as its own parent', () => {
    expect(wouldBeOwnAncestor(AGENCY, AGENCY, parentOf)).toBe(true)
  })

  test('refuses a child as the parent', () => {
    expect(wouldBeOwnAncestor(AGENCY, DIRECTORATE, parentOf)).toBe(true)
  })

  test('refuses a descendant further down as the parent', () => {
    expect(wouldBeOwnAncestor(DEPARTMENT, TEAM, parentOf)).toBe(true)
  })

  test.each([
    ['another top-level organisation', DIRECTORATE, OTHER_DEPARTMENT],
    ['its own grandparent', TEAM, AGENCY],
    ['an organisation in another branch', OTHER_DEPARTMENT, DEPARTMENT]
  ])('S01: Place an Organisation under %s', (_description, id, parentId) => {
    expect(wouldBeOwnAncestor(id, parentId, parentOf)).toBe(false)
  })

  test('refuses any parent in a hierarchy that is already circular, rather than walking for ever', () => {
    const circular = new Map([
      [AGENCY, DIRECTORATE],
      [DIRECTORATE, AGENCY],
      [TEAM, undefined]
    ])

    expect(wouldBeOwnAncestor(TEAM, AGENCY, circular)).toBe(true)
  })
})

describe('#an unknown Organisation Type (S02)', () => {
  test('Reject an unknown Organisation Type: names the code, in the story’s words', () => {
    expect(unknownOrganisationTypeDetail('CHARITY')).toBe(
      '"CHARITY" is not a recognised Organisation Type'
    )
  })

  test.each(['<b>charity</b>', 'charity', 'A "quoted" code', ''])(
    'never sends back %j, which is not a code',
    (code) => {
      expect(unknownOrganisationTypeDetail(code)).toBe(
        'The Organisation Type is not recognised'
      )
    }
  )
})
