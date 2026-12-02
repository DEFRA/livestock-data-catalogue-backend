import {
  BROKEN_PERCENT_ENCODING_PATTERN,
  WEB_ADDRESS_PATTERN
} from '#/common/constants/patterns.js'
import { currentOn } from '#/domain/periods.js'
import { governanceRoles } from '#/reference-data/internal-codes.js'

// The publication checks (S26; rules, section 8): everything a data asset
// needs before catalogue users can see it. Every check runs, so every
// outstanding one is reported at once. Each has a stable code, the story's
// words and the member that fixes it, so the UI can link to the question
// that answers it (A7). The same list feeds the publication checks
// resource, Publish itself and the rule that keeps a deprecated data asset
// complete (rules, section 4.2), so they can never disagree.
//
// The data asset is as the repository gives it: internal IDs as text and
// business dates as Dates. "Today" is the date in London, passed in.

/** The codes of the publication checks, and of the recommendation. */
export const publicationCheckCodes = Object.freeze({
  attributeOutstanding: 'ATTRIBUTE_OUTSTANDING',
  categoryRequired: 'CATEGORY_REQUIRED',
  keywordRequired: 'KEYWORD_REQUIRED',
  jurisdictionRequired: 'JURISDICTION_REQUIRED',
  dataOwnerRequired: 'DATA_OWNER_REQUIRED',
  dataStewardRequired: 'DATA_STEWARD_REQUIRED',
  datesConflict: 'DATES_CONFLICT',
  distributionRequired: 'DISTRIBUTION_REQUIRED',
  distributionAttributeOutstanding: 'DISTRIBUTION_ATTRIBUTE_OUTSTANDING',
  distributionFormatRequired: 'DISTRIBUTION_FORMAT_REQUIRED',
  distributionLicenceRequired: 'DISTRIBUTION_LICENCE_REQUIRED',
  distributionReferenceInvalid: 'DISTRIBUTION_REFERENCE_INVALID',
  informationAssetRequired: 'INFORMATION_ASSET_REQUIRED',
  dataCustodianRecommended: 'DATA_CUSTODIAN_RECOMMENDED'
})

const codes = publicationCheckCodes
const CREATION_DATE = 'creationDate'
const CREATION_DATE_NAME = 'Creation Date'
const MODIFICATION_DATE = 'modificationDate'
const VALID_FROM_DATE = 'validFromDate'
const ONE_DATA_OWNER = 1

// Check 1: each "publish" attribute, by the field it's saved in, its API
// member and its name in S26's words
const PUBLISH_ATTRIBUTES = Object.freeze([
  [
    'accessRightsDescription',
    'accessRightsDescription',
    'Access Rights Description'
  ],
  ['provenanceDescription', 'provenanceDescription', 'Provenance Description'],
  ['creatorPersonId', 'creator', 'Creator'],
  [CREATION_DATE, CREATION_DATE, CREATION_DATE_NAME],
  [MODIFICATION_DATE, MODIFICATION_DATE, 'Modification Date'],
  [VALID_FROM_DATE, VALID_FROM_DATE, 'Valid From Date'],
  ['metadataDate', 'metadataDate', 'Metadata Date'],
  ['dataAssetTypeCode', 'dataAssetType', 'Data Asset Type'],
  ['domainCode', 'domain', 'Domain'],
  ['lifecycleStateCode', 'lifecycleState', 'Lifecycle State'],
  ['updateFrequencyCode', 'updateFrequency', 'Update Frequency']
])

// Checks 2 to 4: lists that need at least 1 item
const REQUIRED_LISTS = Object.freeze([
  [
    'categoryCodes',
    'categories',
    codes.categoryRequired,
    'At least one Category is required'
  ],
  [
    'keywordIds',
    'keywords',
    codes.keywordRequired,
    'At least one Keyword is required'
  ],
  [
    'jurisdictionCodes',
    'jurisdictions',
    codes.jurisdictionRequired,
    'At least one Jurisdiction is required'
  ]
])

/**
 * Pairs of dates where the later can't be before the earlier (rules,
 * section 5.1), by the fields they're saved in, which are also their API
 * members, with their names.
 */
export const DATE_PAIRS = Object.freeze([
  Object.freeze({
    later: MODIFICATION_DATE,
    laterName: 'Modification Date',
    earlier: CREATION_DATE,
    earlierName: CREATION_DATE_NAME
  }),
  Object.freeze({
    later: 'acceptanceDate',
    laterName: 'Acceptance Date',
    earlier: CREATION_DATE,
    earlierName: CREATION_DATE_NAME
  }),
  Object.freeze({
    later: 'validToDate',
    laterName: 'Valid To Date',
    earlier: VALID_FROM_DATE,
    earlierName: 'Valid From Date'
  }),
  Object.freeze({
    later: 'coverageEndDate',
    laterName: 'Coverage End Date',
    earlier: 'coverageStartDate',
    earlierName: 'Coverage Start Date'
  }),
  Object.freeze({
    later: 'nextReviewDate',
    laterName: 'Next Review Date',
    earlier: 'lastReviewedDate',
    earlierName: 'Last Reviewed Date'
  })
])

// Check 9: what each distribution needs, besides its format and licence
const DISTRIBUTION_ATTRIBUTES = Object.freeze([
  ['distributionTypeCode', 'distributionType', 'Distribution Type'],
  ['accessMethodCode', 'accessMethod', 'Access Method'],
  ['authenticationMethodCode', 'authenticationMethod', 'Authentication Method']
])

// Check 12: each address a distribution has, and the schemes it may use
// (BQ24). Broker references are shown as text, never as links, so they
// may also use a message broker's scheme (A2)
const WEB_SCHEMES = Object.freeze(['https', 'http'])
const DISTRIBUTION_REFERENCES = Object.freeze([
  ['accessReference', 'Access Reference', WEB_SCHEMES],
  ['downloadReference', 'Download Reference', WEB_SCHEMES],
  [
    'brokerReference',
    'Broker Reference',
    Object.freeze([...WEB_SCHEMES, 'amqps', 'amqp', 'mqtts', 'mqtt', 'kafka'])
  ]
])
const SCHEME_SEPARATOR = '://'
const HTTPS_SCHEME = 'https'

function check(code, message, member) {
  return { code, message, member }
}

function hasValue(value) {
  return value !== undefined && value !== null
}

function hasItems(list) {
  return Array.isArray(list) && list.length > 0
}

function attributeChecks(dataAsset) {
  return PUBLISH_ATTRIBUTES.filter(
    ([field]) => !hasValue(dataAsset[field])
  ).map(([, member, name]) =>
    check(codes.attributeOutstanding, `${name} is outstanding`, member)
  )
}

function listChecks(dataAsset) {
  return REQUIRED_LISTS.filter(([field]) => !hasItems(dataAsset[field])).map(
    ([, member, code, message]) => check(code, message, member)
  )
}

function currentHolders(dataAsset, roleCode, date) {
  return currentOn(dataAsset.governanceAssignments ?? [], date).filter(
    (assignment) => assignment.governanceRoleCode === roleCode
  )
}

function governanceChecks(dataAsset, today) {
  const member = 'governanceAssignments'
  const owners = currentHolders(dataAsset, governanceRoles.dataOwner, today)
  const stewards = currentHolders(dataAsset, governanceRoles.dataSteward, today)

  return [
    ...(owners.length === ONE_DATA_OWNER
      ? []
      : [
          check(
            codes.dataOwnerRequired,
            'Exactly one current Data Owner is required',
            member
          )
        ]),
    ...(stewards.length > 0
      ? []
      : [
          check(
            codes.dataStewardRequired,
            'At least one current Data Steward is required',
            member
          )
        ])
  ]
}

function isBefore(later, earlier) {
  return later.getTime() < earlier.getTime()
}

/**
 * The pairs of dates that are out of order: the later date is before the
 * earlier one. A pair with a date missing is never out of order.
 * @param {Record<string, unknown>} dataAsset
 * @returns {typeof DATE_PAIRS[number][]}
 */
export function datesOutOfOrder(dataAsset) {
  return DATE_PAIRS.filter(
    ({ later, earlier }) =>
      hasValue(dataAsset[later]) &&
      hasValue(dataAsset[earlier]) &&
      isBefore(dataAsset[later], dataAsset[earlier])
  )
}

/**
 * What a pair of dates out of order says, in S06's words, such as
 * "Modification Date cannot be before Creation Date".
 * @param {typeof DATE_PAIRS[number]} pair
 * @returns {string}
 */
export function dateOrderMessage({ laterName, earlierName }) {
  return `${laterName} cannot be before ${earlierName}`
}

// Check 7. On a first publication, today becomes the Acceptance Date, so
// it's checked against the Creation Date too (A10)
function dateChecks(dataAsset, { today, firstPublication }) {
  const dates = firstPublication
    ? { ...dataAsset, acceptanceDate: dataAsset.acceptanceDate ?? today }
    : dataAsset

  return datesOutOfOrder(dates).map((pair) =>
    check(codes.datesConflict, dateOrderMessage(pair), pair.later)
  )
}

/**
 * Whether an address is a valid absolute URI with one of these schemes, an
 * ASCII host with no user name or password, and then only printable ASCII
 * with no broken percent-encoding (BQ24): the same rules as every other
 * address the catalogue stores.
 * @param {string} address
 * @param {readonly string[]} schemes such as `['https']`
 * @returns {boolean}
 */
export function isAddressWithScheme(address, schemes) {
  if (typeof address !== 'string') {
    return false
  }

  const separator = address.indexOf(SCHEME_SEPARATOR)
  const scheme = address.slice(0, separator)
  // The rest is checked as an `https` address would be
  const asWebAddress = `${HTTPS_SCHEME}${address.slice(separator)}`

  return (
    separator > 0 &&
    schemes.includes(scheme) &&
    WEB_ADDRESS_PATTERN.test(asWebAddress) &&
    !BROKEN_PERCENT_ENCODING_PATTERN.test(address)
  )
}

function distributionChecks(distribution) {
  const { id, name } = distribution
  const memberOf = (member) => `distributions/${id}/${member}`
  const outstanding = DISTRIBUTION_ATTRIBUTES.filter(
    ([field]) => !hasValue(distribution[field])
  ).map(([, member, attributeName]) =>
    check(
      codes.distributionAttributeOutstanding,
      `Distribution "${name}": ${attributeName} is outstanding`,
      memberOf(member)
    )
  )
  const invalidReferences = DISTRIBUTION_REFERENCES.filter(
    ([field, , schemes]) =>
      hasValue(distribution[field]) &&
      !isAddressWithScheme(distribution[field], schemes)
  ).map(([field, referenceName]) =>
    check(
      codes.distributionReferenceInvalid,
      `Distribution "${name}": ${referenceName} is not a valid URI`,
      memberOf(field)
    )
  )

  return [
    ...outstanding,
    ...(hasValue(distribution.distributionFormatCode)
      ? []
      : [
          check(
            codes.distributionFormatRequired,
            `Distribution "${name}" needs a Format`,
            memberOf('distributionFormat')
          )
        ]),
    ...(hasValue(distribution.licenceCode)
      ? []
      : [
          check(
            codes.distributionLicenceRequired,
            `Distribution "${name}" needs a Licence`,
            memberOf('licence')
          )
        ]),
    ...invalidReferences
  ]
}

function distributionsChecks(dataAsset) {
  const distributions = dataAsset.distributions ?? []

  if (distributions.length === 0) {
    return [
      check(
        codes.distributionRequired,
        'At least one Distribution is required',
        'distributions'
      )
    ]
  }

  return distributions.flatMap(distributionChecks)
}

function informationAssetChecks(dataAsset) {
  return hasValue(dataAsset.informationAssetId)
    ? []
    : [
        check(
          codes.informationAssetRequired,
          'Security Classification and Retention Period are required',
          'informationAsset'
        )
      ]
}

/**
 * Every outstanding publication check on a data asset (S26), in the order
 * of the rules, section 8, each with its code, the story's words and the
 * member that fixes it. An empty list means it can be published.
 * @param {Record<string, unknown>} dataAsset
 * @param {{ today: Date, firstPublication?: boolean }} options
 *   `firstPublication` also checks today, which becomes the Acceptance
 *   Date, against the Creation Date (A10)
 * @returns {{ code: string, message: string, member: string }[]}
 */
export function publicationChecks(
  dataAsset,
  { today, firstPublication = false }
) {
  return [
    ...attributeChecks(dataAsset),
    ...listChecks(dataAsset),
    ...governanceChecks(dataAsset, today),
    ...dateChecks(dataAsset, { today, firstPublication }),
    ...distributionsChecks(dataAsset),
    ...informationAssetChecks(dataAsset)
  ]
}

/**
 * The recommendations that don't stop publication (S26): a Data Custodian
 * when there's no current one.
 * @param {{ custodians?: object[] }} dataAsset
 * @param {{ today: Date }} options
 * @returns {{ code: string, message: string, member: string }[]}
 */
export function publicationRecommendations(dataAsset, { today }) {
  return currentOn(dataAsset.custodians ?? [], today).length > 0
    ? []
    : [
        check(
          codes.dataCustodianRecommended,
          'A Data Custodian is recommended',
          'custodians'
        )
      ]
}

function keyOf({ code, member }) {
  return `${code} ${member}`
}

/**
 * The publication checks a change would newly fail: those the data asset
 * fails after the change that it didn't fail before (rules, section 4.2),
 * so a deprecated data asset, which catalogue users can still see, stays
 * complete. Governance is checked for today only, which is all a change to
 * a data asset's details or relationships can affect: BQ26's check of
 * every day from today on comes with B12, which changes governance.
 * @param {Record<string, unknown>} before
 * @param {Record<string, unknown>} after
 * @param {{ today: Date }} options
 * @returns {{ code: string, message: string, member: string }[]}
 */
export function newPublicationProblems(before, after, { today }) {
  const known = new Set(publicationChecks(before, { today }).map(keyOf))

  return publicationChecks(after, { today }).filter(
    (problem) => !known.has(keyOf(problem))
  )
}
