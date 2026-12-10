import { roles } from '#/common/constants/roles.js'
import {
  VISIBLE_PUBLICATION_STATES,
  canManage,
  canSee,
  isCurrentDataSteward,
  isVisibleToEveryone,
  managedDataAssetsOf,
  mayCreateDataAssets,
  mayListManagedDataAssets,
  permissionsFor,
  roleActedIn,
  roleAssignmentRefusal,
  shownAssignments,
  shownCustodians,
  shownRelationships
} from '#/domain/permissions.js'

function day(text) {
  return new Date(`${text}T00:00:00.000Z`)
}

const TODAY = day('2026-11-25')
const STEWARD_ID = '00000000-0000-4000-8000-000000000201'
const OWNER_ID = '00000000-0000-4000-8000-000000000202'
const OTHER_PERSON_ID = '00000000-0000-4000-8000-000000000203'

function assignment(personId, governanceRoleCode, period = {}) {
  return {
    id: `assignment-${personId}-${governanceRoleCode}`,
    personId,
    governanceRoleCode,
    effectiveFromDate: day('2026-01-01'),
    ...period
  }
}

function dataAsset(publicationStateCode, fields = {}) {
  return {
    publicationStateCode,
    governanceAssignments: [
      assignment(STEWARD_ID, 'DATA_STEWARD'),
      assignment(OWNER_ID, 'DATA_OWNER')
    ],
    ...fields
  }
}

const catalogueUser = { roles: [roles.catalogueUser], personId: null }
const steward = { roles: [roles.dataSteward], personId: STEWARD_ID }
const otherSteward = { roles: [roles.dataSteward], personId: OTHER_PERSON_ID }
const administrator = { roles: [roles.administrator], personId: null }
const administratorAndSteward = {
  roles: [roles.administrator, roles.dataSteward],
  personId: OTHER_PERSON_ID
}

describe('#permissions', () => {
  describe('S11: visibility', () => {
    test('catalogue users see published and deprecated data assets only', () => {
      expect(VISIBLE_PUBLICATION_STATES).toEqual(['PUBLISHED', 'DEPRECATED'])
      expect(isVisibleToEveryone('PUBLISHED')).toBe(true)
      expect(isVisibleToEveryone('DEPRECATED')).toBe(true)
      expect(isVisibleToEveryone('DRAFT')).toBe(false)
      expect(isVisibleToEveryone('RETIRED')).toBe(false)
    })

    test('a publication state an administrator added is hidden (fail closed, BQ12)', () => {
      expect(isVisibleToEveryone('UNDER_REVIEW')).toBe(false)
    })

    test.each([
      ['a catalogue user', catalogueUser, false],
      ['a data steward who is not its Data Steward', otherSteward, false],
      ['its current Data Steward', steward, true],
      ['a catalogue administrator', administrator, true]
    ])('a draft is seen by %s: %s', (_scenario, user, seen) => {
      expect(canSee(user, dataAsset('DRAFT'), TODAY)).toBe(seen)
      expect(canSee(user, dataAsset('RETIRED'), TODAY)).toBe(seen)
    })

    test('everyone sees a published data asset', () => {
      expect(canSee(catalogueUser, dataAsset('PUBLISHED'), TODAY)).toBe(true)
    })
  })

  describe('who manages a data asset', () => {
    test('a current Data Steward who holds the DataSteward role (BQ10)', () => {
      expect(canManage(steward, dataAsset('DRAFT'), TODAY)).toBe(true)
    })

    test('not its current Data Steward without the DataSteward role (BQ10)', () => {
      expect(
        canManage(
          { roles: [roles.catalogueUser], personId: STEWARD_ID },
          dataAsset('DRAFT'),
          TODAY
        )
      ).toBe(false)
    })

    test('not its Data Owner, even with the DataOwner role (Q40, BQ9)', () => {
      expect(
        canManage(
          { roles: [roles.dataOwner, roles.dataSteward], personId: OWNER_ID },
          dataAsset('PUBLISHED'),
          TODAY
        )
      ).toBe(false)
    })

    test.each([
      [
        'whose assignment ended yesterday',
        { effectiveToDate: day('2026-11-24') }
      ],
      [
        'whose assignment starts tomorrow',
        { effectiveFromDate: day('2026-11-26') }
      ],
      ['whose assignment was withdrawn (BQ13)', { withdrawnFlag: true }]
    ])('not a Data Steward %s', (_scenario, period) => {
      const asset = dataAsset('DRAFT', {
        governanceAssignments: [assignment(STEWARD_ID, 'DATA_STEWARD', period)]
      })

      expect(canManage(steward, asset, TODAY)).toBe(false)
      expect(isCurrentDataSteward(asset, STEWARD_ID, TODAY)).toBe(false)
    })

    test('not someone who is not a registered person', () => {
      expect(isCurrentDataSteward(dataAsset('DRAFT'), null, TODAY)).toBe(false)
    })

    test('a data asset with no assignments yet is managed only by administrators', () => {
      const asset = { publicationStateCode: 'DRAFT' }

      expect(canManage(steward, asset, TODAY)).toBe(false)
      expect(canManage(administrator, asset, TODAY)).toBe(true)
    })
  })

  describe('S05: who can create a data asset', () => {
    test.each([
      ['a data steward', steward, true],
      [
        'a catalogue administrator who also holds DataSteward (A10)',
        administratorAndSteward,
        true
      ],
      [
        'a catalogue administrator without DataSteward (A10)',
        administrator,
        false
      ],
      ['a catalogue user', catalogueUser, false],
      [
        'a user with only DataOwner (BQ9)',
        { roles: [roles.dataOwner], personId: OWNER_ID },
        false
      ]
    ])('%s: %s', (_scenario, user, allowed) => {
      expect(mayCreateDataAssets(user)).toBe(allowed)
    })
  })

  describe('S17: Only a catalogue administrator assigns governance roles', () => {
    test.each([
      ['a catalogue administrator', administrator, null],
      [
        'a catalogue administrator who also holds DataSteward (A10)',
        administratorAndSteward,
        null
      ],
      [
        'a data steward, even its current Data Steward',
        steward,
        'ASK_CATALOGUE_ADMINISTRATOR'
      ],
      ['a catalogue user', catalogueUser, 'FORBIDDEN'],
      [
        'a user with only DataOwner, even its Data Owner (Q40, BQ9)',
        { roles: [roles.dataOwner], personId: OWNER_ID },
        'FORBIDDEN'
      ]
    ])('%s: %s', (_scenario, user, refusal) => {
      expect(roleAssignmentRefusal(user)).toBe(refusal)
    })
  })

  describe('journey 3: who lists "Your data assets", and which', () => {
    test.each([
      ['a data steward', steward, true],
      ['a catalogue administrator', administrator, true],
      ['a catalogue user', catalogueUser, false],
      [
        'a user with only DataOwner (BQ9)',
        { roles: [roles.dataOwner], personId: OWNER_ID },
        false
      ]
    ])('%s may list them: %s', (_scenario, user, allowed) => {
      expect(mayListManagedDataAssets(user)).toBe(allowed)
    })

    test('a data steward manages the data assets they are a current Data Steward of', () => {
      expect(managedDataAssetsOf(steward)).toEqual({
        dataStewardPersonId: STEWARD_ID
      })
    })

    test('a catalogue administrator manages every data asset, also when they hold DataSteward', () => {
      expect(managedDataAssetsOf(administrator)).toEqual({ every: true })
      expect(managedDataAssetsOf(administratorAndSteward)).toEqual({
        every: true
      })
    })

    test.each([
      [
        'a data steward who is not a registered person',
        { roles: [roles.dataSteward], personId: null }
      ],
      ['a catalogue user', catalogueUser],
      [
        'a registered person with only DataOwner (Q40)',
        { roles: [roles.dataOwner], personId: OWNER_ID }
      ]
    ])('%s manages none', (_scenario, user) => {
      expect(managedDataAssetsOf(user)).toEqual({ none: true })
    })
  })

  describe('A5: meta.permissions', () => {
    const none = {
      canManage: false,
      canAssignRoles: false,
      canPublish: false,
      canDeprecate: false,
      canRetire: false,
      canDelete: false
    }

    test('a never-published draft its Data Steward manages', () => {
      expect(permissionsFor(steward, dataAsset('DRAFT'), TODAY)).toEqual({
        ...none,
        canManage: true,
        canPublish: true,
        canRetire: true,
        canDelete: true
      })
    })

    test('a draft that was published before can no longer be deleted', () => {
      expect(
        permissionsFor(
          steward,
          dataAsset('DRAFT', { acceptanceDate: day('2026-09-01') }),
          TODAY
        ).canDelete
      ).toBe(false)
    })

    test('a published data asset its administrator manages', () => {
      expect(
        permissionsFor(administrator, dataAsset('PUBLISHED'), TODAY)
      ).toEqual({
        ...none,
        canManage: true,
        canAssignRoles: true,
        canDeprecate: true,
        canRetire: true
      })
    })

    test('a deprecated data asset can be retired, not deprecated again', () => {
      expect(permissionsFor(steward, dataAsset('DEPRECATED'), TODAY)).toEqual({
        ...none,
        canManage: true,
        canRetire: true
      })
    })

    test('a retired data asset: managed, but nothing can be done', () => {
      expect(
        permissionsFor(administrator, dataAsset('RETIRED'), TODAY)
      ).toEqual({ ...none, canManage: true })
    })

    test('a data asset in a state an administrator added: nothing can be done (BQ12)', () => {
      expect(permissionsFor(steward, dataAsset('UNDER_REVIEW'), TODAY)).toEqual(
        { ...none, canManage: true }
      )
    })

    test('someone who does not manage it can do nothing', () => {
      expect(
        permissionsFor(catalogueUser, dataAsset('PUBLISHED'), TODAY)
      ).toEqual(none)
      expect(permissionsFor(otherSteward, dataAsset('DRAFT'), TODAY)).toEqual(
        none
      )
    })
  })

  describe('A9: the role a change is made in', () => {
    test.each([
      ['a data steward', steward, {}, 'DATA_STEWARD'],
      [
        'a catalogue administrator',
        administrator,
        {},
        'CATALOGUE_ADMINISTRATOR'
      ],
      [
        'a user with both roles',
        administratorAndSteward,
        {},
        'CATALOGUE_ADMINISTRATOR'
      ],
      [
        'a user with both roles creating a data asset',
        administratorAndSteward,
        { creating: true },
        'DATA_STEWARD'
      ]
    ])('%s acts as %s', (_scenario, user, action, roleCode) => {
      expect(roleActedIn(user, action)).toBe(roleCode)
    })

    test('no user can ever act as SYSTEM, which only the service itself uses', () => {
      for (const user of [
        catalogueUser,
        steward,
        administrator,
        administratorAndSteward
      ]) {
        for (const action of [{}, { creating: true }]) {
          expect(roleActedIn(user, action)).not.toBe('SYSTEM')
        }
      }
    })
  })

  describe('A4: people shown by role', () => {
    const asset = dataAsset('PUBLISHED', {
      governanceAssignments: [
        assignment(STEWARD_ID, 'DATA_STEWARD'),
        assignment(OWNER_ID, 'DATA_OWNER', {
          effectiveToDate: day('2026-06-30')
        }),
        assignment(OTHER_PERSON_ID, 'DATA_OWNER', {
          effectiveFromDate: day('2026-07-01')
        }),
        assignment(OTHER_PERSON_ID, 'DATA_STEWARD', {
          effectiveFromDate: day('2027-01-01')
        }),
        assignment(OWNER_ID, 'DATA_STEWARD', { withdrawnFlag: true })
      ],
      custodians: [
        { id: 'current', effectiveFromDate: day('2026-01-01') },
        {
          id: 'previous',
          effectiveFromDate: day('2025-01-01'),
          effectiveToDate: day('2025-12-31')
        }
      ]
    })

    test('someone who does not manage it gets only the current Data Owner and Data Stewards', () => {
      expect(
        shownAssignments(asset, { manages: false, today: TODAY }).map(
          ({ personId, governanceRoleCode }) => [personId, governanceRoleCode]
        )
      ).toEqual([
        [STEWARD_ID, 'DATA_STEWARD'],
        [OTHER_PERSON_ID, 'DATA_OWNER']
      ])
    })

    test('someone who does not manage it never gets a current assignment in a role an administrator added (BQ12)', () => {
      const withNewRole = {
        governanceAssignments: [
          assignment(STEWARD_ID, 'DATA_STEWARD'),
          assignment(OTHER_PERSON_ID, 'DATA_ADVISER')
        ]
      }

      expect(
        shownAssignments(withNewRole, { manages: false, today: TODAY }).map(
          ({ personId }) => personId
        )
      ).toEqual([STEWARD_ID])
      expect(
        shownAssignments(withNewRole, { manages: true, today: TODAY })
      ).toHaveLength(2)
    })

    test('managers get every assignment: previous, future and withdrawn ones too', () => {
      expect(
        shownAssignments(asset, { manages: true, today: TODAY })
      ).toHaveLength(5)
    })

    test('someone who does not manage it gets only the current Data Custodians', () => {
      expect(
        shownCustodians(asset, { manages: false, today: TODAY }).map(
          ({ id }) => id
        )
      ).toEqual(['current'])
      expect(
        shownCustodians(asset, { manages: true, today: TODAY })
      ).toHaveLength(2)
    })

    test('a data asset with no custodians or assignments shows none', () => {
      const viewer = { manages: false, today: TODAY }

      expect(shownCustodians({}, viewer)).toEqual([])
      expect(shownAssignments({}, viewer)).toEqual([])
    })
  })

  describe('A3: relationships shown by role', () => {
    const asset = {
      relationships: [
        { id: 'visible', targetResourceIdentifier: 'DA11112' },
        { id: 'hidden', targetResourceIdentifier: 'DA11113' },
        {
          id: 'outside',
          targetResourceIdentifier: 'https://example.org/keeper-reports'
        }
      ]
    }
    const visibleIdentifiers = new Set(['DA11112'])

    test('someone who does not manage it gets no relationship to a data asset they can’t see', () => {
      expect(
        shownRelationships(asset, { manages: false, visibleIdentifiers }).map(
          ({ id }) => id
        )
      ).toEqual(['visible', 'outside'])
    })

    test('managers get every relationship, so they can remove one to a data asset they can’t see', () => {
      expect(
        shownRelationships(asset, { manages: true, visibleIdentifiers })
      ).toHaveLength(3)
    })

    test('a data asset with no relationships shows none', () => {
      expect(
        shownRelationships({}, { manages: false, visibleIdentifiers })
      ).toEqual([])
    })
  })
})
