import Joi from 'joi'

import { directoryStatuses } from '#/clients/people-directory.js'
import { httpStatus } from '#/common/constants/http-status.js'
import { LOWER_CASE_UUID_PATTERN } from '#/common/constants/patterns.js'
import { roles } from '#/common/constants/roles.js'
import { auditPersonalDataProvided } from '#/common/helpers/logging/personal-data-provided.js'
import { logRecordSaved } from '#/common/helpers/logging/record-saved.js'
import { collectionNames } from '#/database/collection-names.js'
import { madeByRoles } from '#/reference-data/internal-codes.js'
import { searchWords } from '#/domain/people-searches.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'
import {
  newResourceContent,
  newResourceDocument
} from '#/json-api/new-resource.js'
import {
  pageLinksAndMeta,
  pageMeta,
  pageQueryParameters,
  requestedPage
} from '#/json-api/pages.js'
import { linkedId, toOneRelationship } from '#/json-api/relationships.js'
import { systemMeta } from '#/json-api/resources.js'
import {
  SEARCH_REQUEST_DOCUMENT,
  searchTextOf
} from '#/json-api/search-request.js'
import { callDirectory, describePeople } from '#/plugins/people-directory.js'
import { rateLimitKinds, rateLimitedAs } from '#/plugins/rate-limit.js'
import { findOrganisations } from '#/repositories/organisations.js'
import {
  addPerson,
  findPerson,
  findPersonIdByEntraObjectId,
  listPeople,
  listPeopleWithEntraObjectIds
} from '#/repositories/people.js'
import {
  assertOrganisationExists,
  organisationResource
} from '#/routes/v1/organisations.js'

const PEOPLE = collectionNames.people
const ORGANISATIONS = collectionNames.organisations
const PEOPLE_SEARCHES = 'peopleSearches'
const LIST_ADDRESS = '/v1/people'
const PERSON_ADDRESS = `${LIST_ADDRESS}/{personId}`
const SEARCH_ADDRESS = `${LIST_ADDRESS}/searches`

const ENTRA_OBJECT_ID_POINTER = '/data/attributes/entraObjectId'

// The relationship's name in the API, and the only `include` people have
const ORGANISATION = 'organisation'

// Data stewards choose people for their data assets, and catalogue
// administrators register them (API, section 6.3)
const PEOPLE_READERS = Object.freeze([roles.dataSteward, roles.administrator])

// The person's internal ID in the address. Anything that isn't a lower-case
// UUID gets 404, the same as an unknown one
const ADDRESS_PARAMETERS = Joi.object({
  personId: Joi.string().pattern(LOWER_CASE_UUID_PATTERN).required()
})
const INCLUDE_PARAMETER = { include: Joi.string().valid(ORGANISATION) }
const LIST_QUERY = Joi.object({ ...pageQueryParameters, ...INCLUDE_PARAMETER })
const READ_QUERY = Joi.object(INCLUDE_PARAMETER)

// An Entra Object ID is a lower-case GUID (else 400 INVALID_FORMAT). Any
// text is let through as the organisation's ID, so one that isn't a UUID
// gets 404 UNKNOWN_ORGANISATION, the same as one that names no organisation
// (rules, section 5.1)
const NEW_PERSON = newResourceDocument(
  {
    entraObjectId: Joi.string()
      .trim()
      .empty('')
      .pattern(LOWER_CASE_UUID_PATTERN)
      .required()
  },
  {
    [ORGANISATION]: toOneRelationship(
      ORGANISATIONS,
      Joi.string().allow('')
    ).required()
  }
)

// One line, and one audit event, for each person registered, with only
// their internal ID (`logRecordSaved`): never their Entra Object ID or name
const REGISTERED = Object.freeze({
  record: 'person',
  action: 'person-registered',
  message: 'Person registered',
  roleCode: madeByRoles.catalogueAdministrator
})

// What each route records in the audit stream when it gives people's names
// or email addresses (API, section 9)
const providedBy = Object.freeze({
  list: 'people-listed',
  search: 'people-searched',
  read: 'person-read',
  register: 'person-registered'
})

function addressOf(id) {
  return `${LIST_ADDRESS}/${id}`
}

function isAdministrator(request) {
  return request.auth.credentials.scope.includes(roles.administrator)
}

function changeBy(request) {
  return { userId: request.auth.credentials.user.id, now: new Date() }
}

function notFoundError() {
  return jsonApiError([errorObject('NOT_FOUND')])
}

function alreadyRegisteredError() {
  return jsonApiError([
    errorObject('PERSON_ALREADY_REGISTERED', {
      source: { pointer: ENTRA_OBJECT_ID_POINTER }
    })
  ])
}

function notInDirectoryError() {
  return jsonApiError([
    errorObject('PERSON_NOT_IN_DIRECTORY', {
      source: { pointer: ENTRA_OBJECT_ID_POINTER }
    })
  ])
}

/**
 * A person as a JSON:API resource, with their name and email address from
 * Entra ID, or `null` with the reason in `meta.directoryStatus`. Only
 * catalogue administrators, who register people, see the Entra Object ID
 * (A4): data stewards' person pickers don't need it. A data asset includes
 * it for the people who manage the data asset.
 * @param {object} person as the people repository gives them
 * @param {{ status: string, name: string | null, emailAddress: string | null }} details
 * @param {{ showEntraObjectId: boolean }} view
 * @returns {object}
 */
export function personResource(person, details, { showEntraObjectId }) {
  const { id, entraObjectId, organisationId } = person

  return {
    type: PEOPLE,
    id,
    attributes: {
      ...(showEntraObjectId && { entraObjectId }),
      name: details.name,
      emailAddressReference: details.emailAddress
    },
    relationships: {
      [ORGANISATION]: { data: { type: ORGANISATIONS, id: organisationId } }
    },
    links: { self: addressOf(id) },
    meta: { ...systemMeta(person), directoryStatus: details.status }
  }
}

async function includedOrganisations(request, people) {
  if (request.query.include !== ORGANISATION) {
    return {}
  }

  const organisations = await findOrganisations(
    request.db,
    people.map(({ organisationId }) => organisationId)
  )

  return { included: organisations.map(organisationResource) }
}

function includeParameterOf(request) {
  return request.query.include ? { include: request.query.include } : {}
}

// The people as resources, and their organisations if asked for. Once the
// document is complete, who received the names and email addresses, and
// whose, goes in the audit stream
async function peopleDocument(request, people, details, action) {
  const showEntraObjectId = isAdministrator(request)
  const data = people.map((person) =>
    personResource(person, details.get(person.entraObjectId), {
      showEntraObjectId
    })
  )
  const included = await includedOrganisations(request, people)

  auditPersonalDataProvided(request, {
    action,
    subject: PEOPLE,
    ids: data
      .filter(({ meta }) => meta.directoryStatus === directoryStatuses.found)
      .map(({ id }) => id)
  })

  return { data, ...included }
}

async function describedPeopleDocument(request, people, action) {
  const details = await describePeople(
    request,
    people.map(({ entraObjectId }) => entraObjectId)
  )
  return peopleDocument(request, people, details, action)
}

// Names aren't stored, so the people search looks in Entra ID first. If it
// found more matches than it reads, some registered people could be missed:
// that's logged, without the words, so the limit can be revisited
function warnIfIncomplete(request, complete) {
  if (!complete) {
    request.logger.warn(
      { event: { reason: 'PEOPLE_SEARCH_INCOMPLETE' } },
      'People search read only the first matches in Microsoft Entra ID'
    )
  }
}

const listRoute = {
  method: 'GET',
  path: LIST_ADDRESS,
  options: {
    auth: { access: { scope: [...PEOPLE_READERS] } },
    plugins: rateLimitedAs(rateLimitKinds.peopleSearches),
    validate: { query: LIST_QUERY }
  },
  handler: async (request) => {
    const page = requestedPage(request.query)
    const { total, people } = await listPeople(request.db, {
      skip: page.skip,
      limit: page.size
    })

    return {
      ...(await describedPeopleDocument(request, people, providedBy.list)),
      ...pageLinksAndMeta(
        LIST_ADDRESS,
        page,
        total,
        includeParameterOf(request)
      )
    }
  }
}

const searchRoute = {
  method: 'POST',
  path: SEARCH_ADDRESS,
  options: {
    auth: { access: { scope: [...PEOPLE_READERS] } },
    plugins: rateLimitedAs(rateLimitKinds.peopleSearches),
    validate: { query: LIST_QUERY, payload: SEARCH_REQUEST_DOCUMENT }
  },
  handler: async (request) => {
    const words = searchWords(searchTextOf(request.payload, PEOPLE_SEARCHES))
    const { matches, complete } = await callDirectory(
      request,
      (directory, caller) => directory.findMatchingPeople(caller, words)
    )
    warnIfIncomplete(request, complete)

    const page = requestedPage(request.query)
    const { total, people } = await listPeopleWithEntraObjectIds(
      request.db,
      [...matches.keys()],
      { skip: page.skip, limit: page.size }
    )

    return {
      ...(await peopleDocument(request, people, matches, providedBy.search)),
      meta: pageMeta(page, total)
    }
  }
}

const readRoute = {
  method: 'GET',
  path: PERSON_ADDRESS,
  options: {
    auth: { access: { scope: [...PEOPLE_READERS] } },
    plugins: rateLimitedAs(rateLimitKinds.peopleSearches),
    validate: { params: ADDRESS_PARAMETERS, query: READ_QUERY }
  },
  handler: async (request) => {
    const person = await findPerson(request.db, request.params.personId)

    if (!person) {
      throw notFoundError()
    }

    const { data, ...included } = await describedPeopleDocument(
      request,
      [person],
      providedBy.read
    )

    return { data: data[0], ...included }
  }
}

const registerRoute = {
  method: 'POST',
  path: LIST_ADDRESS,
  options: {
    auth: { access: { scope: [roles.administrator] } },
    plugins: rateLimitedAs(rateLimitKinds.changes),
    validate: { payload: NEW_PERSON }
  },
  handler: async (request, h) => {
    const { attributes, relationships } = newResourceContent(
      request.payload,
      PEOPLE
    )
    const { entraObjectId } = attributes
    const organisationId = linkedId(relationships, ORGANISATION)

    // In the order of the rules, section 5: the organisation exists, the
    // person isn't registered yet, then Entra ID knows them. Entra ID is
    // asked last, so a request that would fail anyway doesn't call it
    await assertOrganisationExists(request.db, organisationId)

    if (await findPersonIdByEntraObjectId(request.db, entraObjectId)) {
      throw alreadyRegisteredError()
    }

    const details = await callDirectory(request, (directory, caller) =>
      directory.readPerson(caller, entraObjectId)
    )

    if (details.status === directoryStatuses.notFound) {
      throw notInDirectoryError()
    }

    const result = await addPerson(
      request.db,
      { entraObjectId, organisationId },
      changeBy(request)
    )

    // Someone registered them a moment ago
    if (!result.added) {
      throw alreadyRegisteredError()
    }

    const { person } = result
    logRecordSaved(request, REGISTERED, person.id)
    const { data } = await peopleDocument(
      request,
      [person],
      new Map([[entraObjectId, details]]),
      providedBy.register
    )

    return h
      .response({ data: data[0] })
      .code(httpStatus.created)
      .location(addressOf(person.id))
  }
}

/**
 * The people API (API, sections 6.3 and 7; S03). Data stewards and
 * catalogue administrators can list, search for and read registered people,
 * each with their name and email address from Microsoft Entra ID and their
 * organisation, so people with the same name can be told apart (A4). A
 * catalogue administrator registers a person by their Entra Object ID, in
 * an organisation that exists, once Entra ID confirms it knows them: only
 * the Entra Object ID and organisation are stored. Names are searched by
 * POST, so they never appear in an address (BD17). People are never
 * changed or deleted in Phase 1 (BQ15).
 */
export const peopleRoutes = [listRoute, searchRoute, readRoute, registerRoute]
