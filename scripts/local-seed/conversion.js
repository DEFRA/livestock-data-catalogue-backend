import { searchWordsOf } from '#/domain/search-words.js'
import { businessDateFromText } from '#/repositories/business-dates.js'
import { toStoredFields } from '#/repositories/data-asset-documents.js'
import { toStoredDistribution } from '#/repositories/distribution-updates.js'
import {
  toStoredAssignment,
  toStoredCustodian
} from '#/repositories/governance-updates.js'
import { idFromText, idToText, newId } from '#/repositories/ids.js'
import {
  SYSTEM_USER_ID,
  createdAttributes
} from '#/repositories/system-attributes.js'

// Turns the seed records, in the prototype's shapes, into the service's
// documents, exactly as the data model, section 8, says: a new internal ID
// for every record and embedded item; names, and people's Entra Object
// IDs, replaced by the linked record's internal ID; business dates as BSON
// dates; system dates and times as BSON dates, with revision 1; and a data
// asset's search words, as the service makes them. The service's own
// conversions store each data asset and its items, so a seeded data asset
// is stored exactly as one saved through the API.

/** The revision of a record that has never changed. */
const FIRST_REVISION = 1

// Every business date a data asset, assignment or custodian can have
const BUSINESS_DATE_FIELDS = new Set([
  'creationDate',
  'acceptanceDate',
  'modificationDate',
  'validFromDate',
  'validToDate',
  'metadataDate',
  'coverageStartDate',
  'coverageEndDate',
  'lastReviewedDate',
  'nextReviewDate',
  'deletionDate',
  'effectiveFromDate',
  'effectiveToDate'
])

// The links to people, which hold an Entra Object ID in the prototype, and
// the person's internal ID in the service (BQ3)
const PEOPLE_LINKS = Object.freeze({
  creatorReference: 'creatorPersonId',
  lastReviewedByName: 'lastReviewedByPersonId',
  approvedByName: 'approvedByPersonId'
})

// What a record links to, as the error for a missing one names it
const AN_ORGANISATION = 'an organisation'
const A_PERSON = 'a person'

/** Seed data that can't be converted, such as a link to a missing record. */
export class SeedDataError extends Error {
  get name() {
    return 'SeedDataError'
  }
}

function newTextId() {
  return idToText(newId())
}

// Each record's new internal ID, as text, by the value others link to it by
function idsBy(records, key) {
  return new Map(records.map((record) => [record[key], newTextId()]))
}

function linkedId(ids, value, { from, to }) {
  const id = ids.get(value)
  if (id === undefined) {
    throw new SeedDataError(`${from} links to ${to} the seed data doesn't have`)
  }
  return id
}

function optionalLink(field, ids, value, names) {
  return value === undefined ? {} : { [field]: linkedId(ids, value, names) }
}

function withBusinessDates(fields) {
  return Object.fromEntries(
    Object.entries(fields).map(([field, value]) => [
      field,
      BUSINESS_DATE_FIELDS.has(field) ? businessDateFromText(value) : value
    ])
  )
}

// A record's own fields, and its system attributes as stored: the
// prototype's made-up user IDs kept, and its dates and times as dates
function withoutSystemAttributes({
  systemCreatedDateTime,
  systemCreatedByUserId,
  systemUpdatedDateTime,
  systemUpdatedByUserId,
  ...fields
}) {
  return {
    fields,
    system: {
      systemCreatedDateTime: new Date(systemCreatedDateTime),
      systemCreatedByUserId,
      systemUpdatedDateTime: new Date(systemUpdatedDateTime),
      systemUpdatedByUserId,
      systemRevisionNumber: FIRST_REVISION
    }
  }
}

// A record whose fields are kept, with its new internal ID
function keptRecord(record, id) {
  const { fields, system } = withoutSystemAttributes(record)
  return { _id: idFromText(id), ...fields, ...system }
}

function toOrganisation(record, links) {
  const { parentOrganisationName, ...rest } = record
  const { parentOrganisationId } = optionalLink(
    'parentOrganisationId',
    links.organisations,
    parentOrganisationName,
    { from: `The organisation ${record.name}`, to: 'a parent organisation' }
  )

  return {
    ...keptRecord(rest, links.organisations.get(record.name)),
    ...(parentOrganisationId && {
      parentOrganisationId: idFromText(parentOrganisationId)
    })
  }
}

function withOrganisation(record, id, links, from) {
  const { organisationName, ...rest } = record
  return {
    ...keptRecord(rest, id),
    organisationId: idFromText(
      linkedId(links.organisations, organisationName, {
        from,
        to: AN_ORGANISATION
      })
    )
  }
}

function toPerson(record, links) {
  return withOrganisation(
    record,
    links.people.get(record.entraObjectId),
    links,
    'A person'
  )
}

function toDeliveryGroup(record, links) {
  return withOrganisation(
    record,
    links.deliveryGroups.get(record.name),
    links,
    `The delivery group ${record.name}`
  )
}

// Keywords have no system attributes in the prototype: like the service's
// starting reference values, they're created by `system` when seeded
function toKeyword(record, links, now) {
  return {
    _id: idFromText(links.keywords.get(record.name)),
    ...record,
    ...createdAttributes({ userId: SYSTEM_USER_ID, now })
  }
}

function toAssignment({ personEntraObjectId, ...period }, links, from) {
  return {
    id: newTextId(),
    personId: linkedId(links.people, personEntraObjectId, {
      from,
      to: A_PERSON
    }),
    ...withBusinessDates(period)
  }
}

function toCustodian({ organisationName, ...period }, links, from) {
  return {
    id: newTextId(),
    organisationId: linkedId(links.organisations, organisationName, {
      from,
      to: AN_ORGANISATION
    }),
    ...withBusinessDates(period)
  }
}

function toDistribution({ dataServiceTitleName, ...fields }, links, from) {
  return {
    id: newTextId(),
    ...fields,
    ...optionalLink('dataServiceId', links.dataServices, dataServiceTitleName, {
      from,
      to: 'a data service'
    })
  }
}

// The data asset's lists, each item with a new internal ID as its `id`
function itemsOf(lists, links, from) {
  const { relationships, governanceAssignments, custodians, distributions } =
    lists
  const each = (items, convert) =>
    items?.map((item) => convert(item, links, from))

  return Object.fromEntries(
    Object.entries({
      relationships: each(relationships, (item) => ({
        id: newTextId(),
        ...item
      })),
      governanceAssignments: each(governanceAssignments, toAssignment),
      custodians: each(custodians, toCustodian),
      distributions: each(distributions, toDistribution)
    }).filter(([, items]) => items !== undefined)
  )
}

function peopleLinksOf(peopleFields, links, from) {
  return Object.assign(
    {},
    ...Object.entries(peopleFields).map(([prototypeField, entraObjectId]) =>
      optionalLink(PEOPLE_LINKS[prototypeField], links.people, entraObjectId, {
        from,
        to: A_PERSON
      })
    )
  )
}

function keywordIdsOf(keywordNames, links, from) {
  return keywordNames === undefined
    ? {}
    : {
        keywordIds: keywordNames.map((keywordName) =>
          linkedId(links.keywords, keywordName, { from, to: 'a keyword' })
        )
      }
}

/**
 * A seed data asset as the routes and rules use it (`toDataAsset`'s
 * form): internal IDs as text, each embedded item's as its `id`, and
 * business dates as dates. With it, its keyword names, for its search
 * words, and its system attributes, as stored.
 * @param {object} record the data asset, in the prototype's shape
 * @param {Record<string, Map<string, string>>} links each collection's
 *   internal IDs, as text, by the value records link to it by
 * @returns {{ dataAsset: object, keywordNames: string[], system: object }}
 */
function toDataAsset(record, links) {
  const { fields, system } = withoutSystemAttributes(record)
  const {
    organisationName,
    deliveryGroupName,
    informationAssetName,
    creatorReference,
    lastReviewedByName,
    approvedByName,
    keywordNames,
    relationships,
    governanceAssignments,
    custodians,
    distributions,
    ...kept
  } = fields
  const from = `The data asset ${record.identifier}`

  return {
    dataAsset: {
      id: newTextId(),
      ...withBusinessDates(kept),
      organisationId: linkedId(links.organisations, organisationName, {
        from,
        to: AN_ORGANISATION
      }),
      ...optionalLink(
        'deliveryGroupId',
        links.deliveryGroups,
        deliveryGroupName,
        { from, to: 'a delivery group' }
      ),
      ...optionalLink(
        'informationAssetId',
        links.informationAssets,
        informationAssetName,
        { from, to: 'an information asset' }
      ),
      ...peopleLinksOf(
        { creatorReference, lastReviewedByName, approvedByName },
        links,
        from
      ),
      ...keywordIdsOf(keywordNames, links, from),
      ...itemsOf(
        { relationships, governanceAssignments, custodians, distributions },
        links,
        from
      )
    },
    keywordNames: keywordNames ?? [],
    system
  }
}

/**
 * Converts the seed records into the service's documents (data model,
 * section 8). Data assets stay in the form the rules check, until
 * `toStoredDataAsset` stores them.
 * @param {Record<string, object[]>} records by collection, already checked
 *   by `recordProblems`
 * @param {{ now: Date }} seeding when the seed runs, when keywords are
 *   created
 * @returns {{ organisations: object[], people: object[], deliveryGroups: object[], dataServices: object[], informationAssets: object[], keywords: object[], dataAssets: { dataAsset: object, keywordNames: string[], system: object }[] }}
 * @throws {SeedDataError} if a record links to one the seed doesn't have
 */
export function convertSeedRecords(records, { now }) {
  const links = {
    organisations: idsBy(records.organisations, 'name'),
    people: idsBy(records.people, 'entraObjectId'),
    deliveryGroups: idsBy(records.deliveryGroups, 'name'),
    dataServices: idsBy(records.dataServices, 'titleName'),
    informationAssets: idsBy(records.informationAssets, 'name'),
    keywords: idsBy(records.keywords, 'name')
  }

  return {
    organisations: records.organisations.map((record) =>
      toOrganisation(record, links)
    ),
    people: records.people.map((record) => toPerson(record, links)),
    deliveryGroups: records.deliveryGroups.map((record) =>
      toDeliveryGroup(record, links)
    ),
    dataServices: records.dataServices.map((record) =>
      keptRecord(record, links.dataServices.get(record.titleName))
    ),
    informationAssets: records.informationAssets.map((record) =>
      keptRecord(record, links.informationAssets.get(record.name))
    ),
    keywords: records.keywords.map((record) => toKeyword(record, links, now)),
    dataAssets: records.dataAssets.map((record) => toDataAsset(record, links))
  }
}

/**
 * A converted data asset as it's stored, with the service's own
 * conversions for its fields and items, revision 1, and the search words
 * from its title, description and keyword names.
 * @param {{ dataAsset: object, keywordNames: string[], system: object }} converted
 * @returns {object}
 */
export function toStoredDataAsset({ dataAsset, keywordNames, system }) {
  const {
    id,
    relationships,
    governanceAssignments,
    custodians,
    distributions,
    ...fields
  } = dataAsset
  return {
    _id: idFromText(id),
    ...toStoredFields(fields),
    ...withoutUndefined({
      relationships: stored(relationships, toStoredRelationship),
      governanceAssignments: stored(governanceAssignments, toStoredAssignment),
      custodians: stored(custodians, toStoredCustodian),
      distributions: stored(distributions, toStoredDistribution)
    }),
    ...system,
    ...searchWordsOf({
      titleName: fields.titleName,
      description: fields.description,
      keywordNames
    })
  }
}

function stored(items, store) {
  return items?.map(store)
}

function toStoredRelationship({ id, ...relationship }) {
  return { _id: idFromText(id), ...relationship }
}

function withoutUndefined(fields) {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined)
  )
}
