import { collectionNames } from '#/database/collection-names.js'
import {
  securityClassifications,
  updateFrequencies
} from '#/reference-data/code-lists.js'
import { codesOf } from '#/reference-data/frozen-list.js'
import { keywordLanguageCodes } from '#/reference-data/internal-codes.js'
import { findKnownCodes } from '#/repositories/reference-values.js'

// The codes the starting records use, and a check that every one is in the
// seeded lists, for the one-off change `2026-12-add-starting-records`.

// The codes each reference collection must hold, from every record that
// uses one: [collection, codes]
function codesUsedBy(records) {
  const distributions = records.dataAssets.flatMap(
    ({ distributions: listed }) => listed
  )
  const c = collectionNames
  const unique = (values) => [...new Set(values)]

  return [
    [
      c.organisationTypes,
      unique(records.organisations.map((o) => o.organisationTypeCode))
    ],
    [
      c.dataAssetTypes,
      unique(records.dataAssets.map((d) => d.dataAssetTypeCode))
    ],
    [c.domains, unique(records.dataAssets.map((d) => d.domainCode))],
    [
      c.dataAssetLifecycleStates,
      unique(records.dataAssets.map((d) => d.lifecycleStateCode))
    ],
    [c.categories, unique(records.dataAssets.flatMap((d) => d.categoryCodes))],
    [
      c.jurisdictions,
      unique(records.dataAssets.flatMap((d) => d.jurisdictionCodes))
    ],
    [
      c.distributionTypes,
      unique(distributions.map((d) => d.distributionTypeCode))
    ],
    [c.accessMethods, unique(distributions.map((d) => d.accessMethodCode))],
    [
      c.distributionFormats,
      unique(distributions.map((d) => d.distributionFormatCode))
    ]
  ]
}

// The codes held in code, not in the database
function codesHeldInCode(records) {
  return [
    [
      'securityClassifications',
      codesOf(securityClassifications),
      records.informationAssets.map((a) => a.securityClassificationCode)
    ],
    [
      'updateFrequencies',
      codesOf(updateFrequencies),
      records.dataAssets.map((d) => d.updateFrequencyCode)
    ],
    [
      'keyword languages',
      keywordLanguageCodes,
      records.keywords.map((k) => k.languageCode)
    ]
  ]
}

/**
 * Fails, before anything is added, with a clear error if a record uses a
 * code the seeded lists don't have.
 * @param {import('mongodb').Db} db
 * @param {object} records the starting records
 * @returns {Promise<void>}
 */
export async function assertCodesExist(db, records) {
  const missing = []

  for (const [list, known, used] of codesHeldInCode(records)) {
    for (const code of used.filter((value) => !known.includes(value))) {
      missing.push(`${list} ${code}`)
    }
  }

  const lists = codesUsedBy(records)
  // From the primary, like every other lookup in this change: the reference
  // lists were seeded a moment ago, and a secondary may not have them yet
  const found = await Promise.all(
    lists.map(([collectionName, codes]) =>
      findKnownCodes(db, collectionName, codes, { fromPrimary: true })
    )
  )
  lists.forEach(([collectionName, codes], position) => {
    for (const code of codes.filter(
      (value) => !found[position].includes(value)
    )) {
      missing.push(`${collectionName} ${code}`)
    }
  })

  if (missing.length > 0) {
    throw new Error(
      `The starting records use codes that are not in the seeded lists: ${missing.join(', ')}`
    )
  }
}
