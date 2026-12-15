import { collectionNames } from '#/database/collection-names.js'
import {
  securityClassifications,
  updateFrequencies
} from '#/reference-data/code-lists.js'
import { codesOf } from '#/reference-data/frozen-list.js'
import { keywordLanguageCodes } from '#/reference-data/internal-codes.js'
import { findKnownCodes } from '#/repositories/reference-values.js'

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

export async function assertCodesExist(db, records) {
  const missing = []

  for (const [list, known, used] of codesHeldInCode(records)) {
    for (const code of used.filter((value) => !known.includes(value))) {
      missing.push(`${list} ${code}`)
    }
  }

  const lists = codesUsedBy(records)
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
