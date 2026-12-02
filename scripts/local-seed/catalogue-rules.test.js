import { catalogueProblems } from './catalogue-rules.js'
import { convertSeedRecords } from './conversion.js'
import { readSeedRecords } from './seed-records.js'

const NOW = new Date('2026-12-02T08:00:00.000Z')
const TODAY = new Date('2026-12-02T00:00:00.000Z')
const day = (text) => new Date(`${text}T00:00:00.000Z`)

describe('#local seed rules', () => {
  let records

  beforeAll(async () => {
    records = await readSeedRecords()
  })

  // The seed data converted, with one change made to it first
  function problemsWith(change, today = TODAY) {
    const changed = structuredClone(records)
    change?.(changed)
    return catalogueProblems(convertSeedRecords(changed, { now: NOW }), {
      today
    })
  }

  function dataAsset(changed, identifier) {
    return changed.dataAssets.find((record) => record.identifier === identifier)
  }

  test('The seeded data passes every rule today', () => {
    expect(problemsWith()).toEqual([])
  })

  test('The seeded data still passes every rule years from now', () => {
    expect(problemsWith(undefined, day('2036-12-02'))).toEqual([])
  })

  test('Every Published and Deprecated data asset passes the S26 publication checks', () => {
    const visible = records.dataAssets.filter(({ publicationStateCode }) =>
      ['PUBLISHED', 'DEPRECATED'].includes(publicationStateCode)
    )

    expect(visible).toHaveLength(12)
    expect(problemsWith()).toEqual([])
  })

  describe('Data that breaks a rule is reported', () => {
    test.each([
      [
        'an organisation type not in its list',
        (changed) => {
          changed.organisations[0].organisationTypeCode = 'CHARITY'
        },
        'The organisation Example Department: organisationTypeCode CHARITY is not in its list'
      ],
      [
        'an organisation that is its own ancestor',
        (changed) => {
          changed.organisations[0].parentOrganisationName =
            'Example Animal Health Agency'
        },
        'The organisation Example Department: is its own ancestor'
      ],
      [
        'a security classification not in its list',
        (changed) => {
          changed.informationAssets[0].securityClassificationCode = 'SECRETIVE'
        },
        'The information asset Livestock Traceability Records: securityClassificationCode SECRETIVE is not in its list'
      ],
      [
        'a category not in its list',
        (changed) => {
          dataAsset(changed, 'DA11111').categoryCodes.push('GOATS')
        },
        'The data asset DA11111: categoryCodes GOATS is not in its list'
      ],
      [
        "a distribution's licence not in its list",
        (changed) => {
          dataAsset(changed, 'DA11111').distributions[0].licenceCode = 'GPL'
        },
        'The data asset DA11111: licenceCode GPL is not in its list'
      ],
      [
        'a published data asset with no distribution',
        (changed) => {
          delete dataAsset(changed, 'DA11111').distributions
        },
        'The data asset DA11111: At least one Distribution is required'
      ],
      [
        'a published data asset with no Data Owner today',
        (changed) => {
          dataAsset(
            changed,
            'DA11111'
          ).governanceAssignments[0].effectiveToDate = '2026-11-30'
        },
        'The data asset DA11111: Exactly one current Data Owner is required'
      ],
      [
        'a published data asset that was never published',
        (changed) => {
          delete dataAsset(changed, 'DA11113').acceptanceDate
        },
        'The data asset DA11113: has no Acceptance Date, which its first publication sets'
      ],
      [
        'a deprecated data asset whose Data Owner leaves',
        (changed) => {
          dataAsset(
            changed,
            'DA11114'
          ).governanceAssignments[0].effectiveToDate = '2027-01-31'
        },
        'The data asset DA11114: has no Data Owner from 2027-02-01'
      ],
      [
        'a deprecated data asset with no Data Owner for a time',
        (changed) => {
          const { governanceAssignments } = dataAsset(changed, 'DA11114')
          const later = { ...governanceAssignments[0] }
          later.effectiveFromDate = '2027-03-01'
          governanceAssignments[0].effectiveToDate = '2027-01-31'
          governanceAssignments.push(later)
        },
        'The data asset DA11114: has no Data Owner for a time from 2027-02-01'
      ],
      [
        'a deprecated data asset whose Data Steward leaves',
        (changed) => {
          dataAsset(
            changed,
            'DA11114'
          ).governanceAssignments[1].effectiveToDate = '2027-01-31'
        },
        'The data asset DA11114: has no Data Steward from 2027-02-01'
      ],
      [
        'dates out of order',
        (changed) => {
          dataAsset(changed, 'DA11112').creationDate = '2026-01-02'
          dataAsset(changed, 'DA11112').modificationDate = '2026-01-01'
        },
        'The data asset DA11112: Modification Date cannot be before Creation Date'
      ],
      [
        'a Deletion Date on a data asset that was never published',
        (changed) => {
          dataAsset(changed, 'DA11116').deletionDate = '2026-01-01'
        },
        'The data asset DA11116: has a Deletion Date, which only a data asset retired after it was published has'
      ],
      [
        'an assignment that ends before it starts',
        (changed) => {
          dataAsset(
            changed,
            'DA11112'
          ).governanceAssignments[0].effectiveToDate = '2026-09-30'
        },
        'The data asset DA11112: has a governance assignment that ends before it starts'
      ],
      [
        'the same person in the same role twice at once',
        (changed) => {
          const { governanceAssignments } = dataAsset(changed, 'DA11112')
          governanceAssignments.push({
            ...governanceAssignments[0],
            effectiveFromDate: '2026-11-01'
          })
        },
        'The data asset DA11112: has governance assignments that break ASSIGNMENT_OVERLAP'
      ],
      [
        'a custodian that ends before it starts',
        (changed) => {
          dataAsset(changed, 'DA11115').custodians[0].effectiveToDate =
            '2022-01-01'
        },
        'The data asset DA11115: has a Data Custodian that ends before it starts'
      ],
      [
        'the same custodian twice from the same date',
        (changed) => {
          const { custodians } = dataAsset(changed, 'DA11115')
          custodians.push({ ...custodians[0] })
        },
        'The data asset DA11115: has the same Data Custodian twice from the same date'
      ],
      [
        'a relationship to a data asset the seed does not have',
        (changed) => {
          dataAsset(
            changed,
            'DA11118'
          ).relationships[0].targetResourceIdentifier = 'DA1111C'
        },
        "The data asset DA11118: relates to DA1111C, which the seed data doesn't have"
      ],
      [
        'a relationship to itself',
        (changed) => {
          dataAsset(
            changed,
            'DA11118'
          ).relationships[0].targetResourceIdentifier = 'DA11118'
        },
        'The data asset DA11118: relates to itself, or to a target that is neither a data asset nor an https address'
      ],
      [
        'a relationship to an address that is not https',
        (changed) => {
          dataAsset(
            changed,
            'DA11118'
          ).relationships[0].targetResourceIdentifier =
            'http://example.org/register'
        },
        'The data asset DA11118: relates to itself, or to a target that is neither a data asset nor an https address'
      ]
    ])('%s', (_name, change, problem) => {
      expect(problemsWith(change)).toContain(problem)
    })

    test('The same relationship twice', () => {
      expect(
        problemsWith((changed) => {
          const { relationships } = dataAsset(changed, 'DA11118')
          relationships.push({ ...relationships[0] })
        })
      ).toEqual(['The data asset DA11118: records the same relationship twice'])
    })

    test('2 distributions with the same name, ignoring case', () => {
      expect(
        problemsWith((changed) => {
          const { distributions } = dataAsset(changed, 'DA11111')
          distributions[1].name = distributions[0].name.toUpperCase()
        })
      ).toEqual([
        'The data asset DA11111: has more than one distribution named Movements API',
        'The data asset DA11111: has more than one distribution named MOVEMENTS API'
      ])
    })

    test('2 Data Owners at once on a deprecated data asset', () => {
      expect(
        problemsWith((changed) => {
          const { governanceAssignments } = dataAsset(changed, 'DA11114')
          governanceAssignments.push({
            ...governanceAssignments[0],
            personEntraObjectId: '00000000-0000-4000-8000-000000000001',
            effectiveFromDate: '2027-01-04'
          })
        })
      ).toEqual(
        expect.arrayContaining([
          'The data asset DA11114: has governance assignments that break DATA_OWNER_OVERLAP',
          'The data asset DA11114: has more than one Data Owner from 2027-01-04'
        ])
      )
    })
  })
})
