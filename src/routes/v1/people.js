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

const ORGANISATION = 'organisation'

const PEOPLE_READERS = Object.freeze([roles.dataSteward, roles.administrator])

const ADDRESS_PARAMETERS = Joi.object({
  personId: Joi.string().pattern(LOWER_CASE_UUID_PATTERN).required()
})
const INCLUDE_PARAMETER = { include: Joi.string().valid(ORGANISATION) }
const LIST_QUERY = Joi.object({ ...pageQueryParameters, ...INCLUDE_PARAMETER })
const READ_QUERY = Joi.object(INCLUDE_PARAMETER)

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

const REGISTERED = Object.freeze({
  record: 'person',
  action: 'person-registered',
  message: 'Person registered',
  roleCode: madeByRoles.catalogueAdministrator
})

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

export const peopleRoutes = [listRoute, searchRoute, readRoute, registerRoute]
