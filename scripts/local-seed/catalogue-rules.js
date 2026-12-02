import { collectionNames } from '#/database/collection-names.js'
import {
  governanceGapKinds,
  newGovernanceGaps
} from '#/domain/governance-coverage.js'
import {
  addCustodianProblem,
  assignmentPeriodProblem,
  endsBeforeItStarts
} from '#/domain/governance.js'
import { isDistributionNameInUse } from '#/domain/distributions.js'
import {
  relationshipProblem,
  relationshipProblems,
  relationshipTargetKind,
  relationshipTargetKinds
} from '#/domain/data-asset-relationships.js'
import { wouldBeOwnAncestor } from '#/domain/organisations.js'
import { isVisibleToEveryone } from '#/domain/permissions.js'
import {
  dateOrderMessage,
  datesOutOfOrder,
  publicationChecks
} from '#/domain/publication-checks.js'
import {
  relationshipTypes,
  securityClassifications,
  updateFrequencies
} from '#/reference-data/code-lists.js'
import { codesOf } from '#/reference-data/frozen-list.js'
import {
  governanceRoles,
  publicationStates
} from '#/reference-data/internal-codes.js'
import { referenceValues } from '#/reference-data/reference-values.js'
import { businessDateToText } from '#/repositories/business-dates.js'
import { idToText } from '#/repositories/ids.js'

// Whether the converted seed data passes every rule the service applies to
// what it saves, using the service's own rules: every code in its list,
// the organisation hierarchy, dates in order, the governance rules, the
// distribution and relationship rules, and the S26 publication checks for
// every Published and Deprecated data asset, which catalogue users see.
// The database's validators and unique indexes check the rest when the
// seed is written.

function referenceCodes(collectionName) {
  return new Set(codesOf(referenceValues[collectionName]))
}

// Each code field, with the codes its list starts with: the service's
// seeded reference lists, and its code lists
const KNOWN_CODES = Object.freeze({
  organisationTypeCode: referenceCodes(collectionNames.organisationTypes),
  securityClassificationCode: new Set(codesOf(securityClassifications)),
  publicationStateCode: referenceCodes(collectionNames.publicationStates),
  dataAssetTypeCode: referenceCodes(collectionNames.dataAssetTypes),
  domainCode: referenceCodes(collectionNames.domains),
  lifecycleStateCode: referenceCodes(collectionNames.dataAssetLifecycleStates),
  updateFrequencyCode: new Set(codesOf(updateFrequencies)),
  categoryCodes: referenceCodes(collectionNames.categories),
  jurisdictionCodes: referenceCodes(collectionNames.jurisdictions),
  governanceRoleCode: referenceCodes(collectionNames.dataAssetGovernanceRoles),
  distributionTypeCode: referenceCodes(collectionNames.distributionTypes),
  accessMethodCode: referenceCodes(collectionNames.accessMethods),
  distributionFormatCode: referenceCodes(collectionNames.distributionFormats),
  authenticationMethodCode: referenceCodes(
    collectionNames.authenticationMethods
  ),
  licenceCode: referenceCodes(collectionNames.licences),
  relationshipTypeCode: new Set(codesOf(relationshipTypes))
})

const ITEM_LISTS = Object.freeze([
  'relationships',
  'governanceAssignments',
  'custodians',
  'distributions'
])

function unknownCodes(record) {
  return Object.entries(record)
    .filter(([field]) => Object.hasOwn(KNOWN_CODES, field))
    .flatMap(([field, value]) =>
      [value]
        .flat()
        .filter((code) => !KNOWN_CODES[field].has(code))
        .map((code) => `${field} ${code} is not in its list`)
    )
}

function unknownCodesIn(dataAsset) {
  return [
    ...unknownCodes(dataAsset),
    ...ITEM_LISTS.flatMap((list) =>
      (dataAsset[list] ?? []).flatMap(unknownCodes)
    )
  ]
}

function organisationProblems(organisations) {
  const parentOf = new Map(
    organisations.map(({ _id, parentOrganisationId }) => [
      idToText(_id),
      parentOrganisationId && idToText(parentOrganisationId)
    ])
  )

  return organisations.flatMap((organisation) => {
    const id = idToText(organisation._id)
    const circular =
      parentOf.get(id) !== undefined &&
      wouldBeOwnAncestor(id, parentOf.get(id), parentOf)

    return [
      ...unknownCodes(organisation),
      ...(circular ? ['is its own ancestor'] : [])
    ].map((problem) => `The organisation ${organisation.name}: ${problem}`)
  })
}

function informationAssetProblems(informationAssets) {
  return informationAssets.flatMap((informationAsset) =>
    unknownCodes(informationAsset).map(
      (problem) => `The information asset ${informationAsset.name}: ${problem}`
    )
  )
}

const governanceGapKindNames = Object.freeze({
  [governanceGapKinds.noDataOwner]: 'has no Data Owner',
  [governanceGapKinds.dataOwnerGap]: 'has no Data Owner for a time',
  [governanceGapKinds.dataOwnerOverlap]: 'has more than one Data Owner',
  [governanceGapKinds.noDataSteward]: 'has no Data Steward'
})

// A data asset with exactly 1 Data Owner and a Data Steward from today on,
// for ever: any day the seeded one lacks them is then a new gap (BQ26)
function fullyGovernedFrom(today) {
  return {
    governanceAssignments: [
      {
        governanceRoleCode: governanceRoles.dataOwner,
        effectiveFromDate: today
      },
      {
        governanceRoleCode: governanceRoles.dataSteward,
        effectiveFromDate: today
      }
    ]
  }
}

// What catalogue users see must pass the publication checks (S26), have
// been published, and, if deprecated, keep its Data Owner and Data
// Steward on every day from today on (BQ26)
function visibilityProblems(dataAsset, today) {
  if (!isVisibleToEveryone(dataAsset.publicationStateCode)) {
    return []
  }

  const gaps =
    dataAsset.publicationStateCode === publicationStates.deprecated
      ? newGovernanceGaps(fullyGovernedFrom(today), dataAsset, { today })
      : []

  return [
    ...publicationChecks(dataAsset, { today }).map(({ message }) => message),
    ...(dataAsset.acceptanceDate
      ? []
      : ['has no Acceptance Date, which its first publication sets']),
    ...gaps.map(
      ({ kind, from }) =>
        `${governanceGapKindNames[kind]} from ${businessDateToText(from)}`
    )
  ]
}

// Only a published or deprecated data asset gets a Deletion Date, when
// it's retired, so it has an Acceptance Date (S06, Q22)
function deletionDateProblems({
  deletionDate,
  publicationStateCode,
  acceptanceDate
}) {
  const allowed =
    deletionDate === undefined ||
    (publicationStateCode === publicationStates.retired &&
      acceptanceDate !== undefined)

  return allowed
    ? []
    : [
        'has a Deletion Date, which only a data asset retired after it was published has'
      ]
}

function periodProblems(items, label) {
  return items
    .filter(endsBeforeItStarts)
    .map(() => `has a ${label} that ends before it starts`)
}

function governanceProblems(dataAsset) {
  const assignments = dataAsset.governanceAssignments ?? []
  const custodians = dataAsset.custodians ?? []

  return [
    ...periodProblems(assignments, 'governance assignment'),
    ...assignments
      .map((assignment) => assignmentPeriodProblem(assignments, assignment))
      .filter((problem) => problem !== null)
      .map((problem) => `has governance assignments that break ${problem}`),
    ...periodProblems(custodians, 'Data Custodian'),
    ...custodians
      .filter(
        (custodian, index) =>
          addCustodianProblem(
            { custodians: custodians.slice(0, index) },
            custodian
          ) !== null
      )
      .map(() => 'has the same Data Custodian twice from the same date')
  ]
}

function distributionProblems(dataAsset) {
  return (dataAsset.distributions ?? [])
    .filter(({ id, name }) =>
      isDistributionNameInUse(dataAsset, name, { exceptId: id })
    )
    .map(({ name }) => `has more than one distribution named ${name}`)
}

function relationshipTargetProblem(dataAsset, target, identifiers) {
  const kind = relationshipTargetKind(target, dataAsset.identifier)

  if (kind === relationshipTargetKinds.dataAsset && !identifiers.has(target)) {
    return `relates to ${target}, which the seed data doesn't have`
  }
  return [
    relationshipTargetKinds.itself,
    relationshipTargetKinds.invalid
  ].includes(kind)
    ? 'relates to itself, or to a target that is neither a data asset nor an https address'
    : null
}

function relationshipProblemsOf(dataAsset, identifiers) {
  const relationships = dataAsset.relationships ?? []

  return relationships.flatMap((relationship, index) => {
    const recorded =
      relationshipProblem(
        { relationships: relationships.slice(0, index) },
        relationship
      ) === relationshipProblems.alreadyRecorded

    return [
      relationshipTargetProblem(
        dataAsset,
        relationship.targetResourceIdentifier,
        identifiers
      ),
      recorded ? 'records the same relationship twice' : null
    ].filter((problem) => problem !== null)
  })
}

function dataAssetProblems(dataAsset, { today, identifiers }) {
  return [
    ...unknownCodesIn(dataAsset),
    ...datesOutOfOrder(dataAsset).map(dateOrderMessage),
    ...deletionDateProblems(dataAsset),
    ...governanceProblems(dataAsset),
    ...distributionProblems(dataAsset),
    ...relationshipProblemsOf(dataAsset, identifiers),
    ...visibilityProblems(dataAsset, today)
  ].map((problem) => `The data asset ${dataAsset.identifier}: ${problem}`)
}

/**
 * Every rule the converted seed data breaks, if any: an empty list means it
 * can be seeded.
 * @param {ReturnType<typeof import('./conversion.js').convertSeedRecords>} catalogue
 * @param {{ today: Date }} options today's date in London
 * @returns {string[]} one line for each problem, naming the record
 */
export function catalogueProblems(catalogue, { today }) {
  const identifiers = new Set(
    catalogue.dataAssets.map(({ dataAsset }) => dataAsset.identifier)
  )

  return [
    ...organisationProblems(catalogue.organisations),
    ...informationAssetProblems(catalogue.informationAssets),
    ...catalogue.dataAssets.flatMap(({ dataAsset }) =>
      dataAssetProblems(dataAsset, { today, identifiers })
    )
  ]
}
