import Joi from 'joi'

import {
  DATA_ASSET_IDENTIFIER_PATTERN,
  LOWER_CASE_UUID_PATTERN
} from '#/common/constants/patterns.js'
import { requestFields } from '#/json-api/request-fields.js'

// The seed records' shapes, with each field checked by the same Joi
// schemas the API checks what users send (`requestFields`): lengths,
// characters, codes, dates and addresses. A record with a field these
// don't list is refused, so nothing the seed doesn't convert can be
// loaded. The shapes are the prototype's, as the seed data's README says.

const { code, name, text, webAddress, businessDate } = requestFields

// A made-up Entra Object ID, as people and the prototype's user IDs are
const entraObjectId = Joi.string().pattern(LOWER_CASE_UUID_PATTERN)
// A date and time, as the prototype writes them: in UTC, to the second
const dateTime = Joi.string().isoDate().pattern(/Z$/)
const codes = Joi.array().items(code.required()).unique()

const systemAttributes = {
  systemCreatedDateTime: dateTime.required(),
  systemCreatedByUserId: entraObjectId.required(),
  systemUpdatedDateTime: dateTime.required(),
  systemUpdatedByUserId: entraObjectId.required()
}

const period = {
  effectiveFromDate: businessDate.required(),
  effectiveToDate: businessDate,
  withdrawnFlag: Joi.boolean().strict()
}

const organisation = Joi.object({
  name: name.required(),
  abbreviatedName: name,
  description: text,
  websiteReference: webAddress,
  parentOrganisationName: name,
  organisationTypeCode: code.required(),
  ...systemAttributes
})

const person = Joi.object({
  entraObjectId: entraObjectId.required(),
  organisationName: name.required(),
  ...systemAttributes
})

const deliveryGroup = Joi.object({
  name: name.required(),
  organisationName: name.required(),
  description: text,
  ...systemAttributes
})

const dataService = Joi.object({
  titleName: name.required(),
  description: text,
  endpointReference: webAddress.required(),
  ...systemAttributes
})

const informationAsset = Joi.object({
  name: name.required(),
  securityClassificationCode: code.required(),
  retentionPeriodDescription: text.required(),
  ...systemAttributes
})

const keyword = Joi.object({
  name: name.required(),
  languageCode: requestFields.languageCode.required()
})

const distribution = Joi.object({
  name: name.required(),
  description: text,
  distributionTypeCode: code,
  accessMethodCode: code,
  distributionFormatCode: code,
  authenticationMethodCode: code,
  licenceCode: code,
  dataServiceTitleName: name,
  accessReference: webAddress,
  downloadReference: webAddress,
  brokerReference: requestFields.brokerAddress,
  topicName: name,
  byteSizeQuantity: requestFields.byteSize,
  versionNumber: name
})

const relationship = Joi.object({
  // Checked by the relationship rules, which also know the identifiers
  targetResourceIdentifier: Joi.string().required(),
  relationshipTypeCode: code.required(),
  description: text
})

const governanceAssignment = Joi.object({
  personEntraObjectId: entraObjectId.required(),
  governanceRoleCode: code.required(),
  ...period
})

const custodian = Joi.object({
  organisationName: name.required(),
  ...period
})

const dataAsset = Joi.object({
  identifier: Joi.string().pattern(DATA_ASSET_IDENTIFIER_PATTERN).required(),
  titleName: name.required(),
  description: text.required(),
  organisationName: name.required(),
  publicationStateCode: code.required(),
  dataAssetTypeCode: code,
  domainCode: code,
  lifecycleStateCode: code,
  updateFrequencyCode: code,
  accessRightsDescription: text,
  provenanceDescription: text,
  creatorReference: entraObjectId,
  creationDate: businessDate,
  acceptanceDate: businessDate,
  modificationDate: businessDate,
  validFromDate: businessDate,
  validToDate: businessDate,
  metadataDate: businessDate,
  coverageStartDate: businessDate,
  coverageEndDate: businessDate,
  spatialCoverageDescription: text,
  versionNumber: name,
  lastReviewedDate: businessDate,
  nextReviewDate: businessDate,
  reviewFrequencyMonthQuantity: requestFields.reviewFrequency,
  lastReviewedByName: entraObjectId,
  approvedByName: entraObjectId,
  deletionDate: businessDate,
  deliveryGroupName: name,
  informationAssetName: name,
  categoryCodes: codes,
  keywordNames: Joi.array().items(name.required()).unique(),
  jurisdictionCodes: codes,
  relationships: Joi.array().items(relationship),
  governanceAssignments: Joi.array().items(governanceAssignment),
  custodians: Joi.array().items(custodian),
  distributions: Joi.array().items(distribution),
  ...systemAttributes
})

function recordsOf(record) {
  return Joi.array().items(record).min(1).required()
}

/** Each seed file's records, by the collection they're loaded into. */
export const recordSchemas = Object.freeze({
  organisations: recordsOf(organisation),
  people: recordsOf(person),
  deliveryGroups: recordsOf(deliveryGroup),
  dataServices: recordsOf(dataService),
  informationAssets: recordsOf(informationAsset),
  keywords: recordsOf(keyword),
  dataAssets: recordsOf(dataAsset)
})
