import { frozenList } from '#/reference-data/frozen-list.js'

// The 3 code lists with no entity in the logical model V0.11 (doc 15,
// section 7.2). None of their stories lets anyone add a value, so they live
// here, not in the database: only a reviewed code change and a new release
// can change one (data model, section 3.9).

// How often a data asset's data is updated (S12, proposed values)
export const updateFrequencies = frozenList([
  { code: 'REAL_TIME', name: 'Real time' },
  { code: 'DAILY', name: 'Daily' },
  { code: 'WEEKLY', name: 'Weekly' },
  { code: 'MONTHLY', name: 'Monthly' },
  { code: 'QUARTERLY', name: 'Quarterly' },
  { code: 'ANNUALLY', name: 'Annually' },
  { code: 'IRREGULAR', name: 'Irregular' },
  { code: 'NOT_UPDATED', name: 'Not updated' }
])

// How a data asset relates to another resource (S16), with the names and
// meanings the data architect gave (LDAT-235, answer 20), worded as his
// starting-records workbook gives them (8 December 2026, LDATSPR-69)
export const relationshipTypes = frozenList([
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

// How sensitive an information asset is, under the Government Security
// Classifications (S25, Q6)
export const securityClassifications = frozenList([
  { code: 'OFFICIAL', name: 'OFFICIAL' },
  { code: 'OFFICIAL_SENSITIVE', name: 'OFFICIAL-SENSITIVE' },
  { code: 'SECRET', name: 'SECRET' },
  { code: 'TOP_SECRET', name: 'TOP SECRET' }
])
