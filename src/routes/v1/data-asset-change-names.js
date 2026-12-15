import { directoryStatuses } from '#/clients/people-directory.js'
import { LOWER_CASE_UUID_PATTERN } from '#/common/constants/patterns.js'
import { auditPersonalDataProvided } from '#/common/helpers/logging/personal-data-provided.js'
import { collectionNames } from '#/database/collection-names.js'
import {
  NAME_NOT_AVAILABLE,
  codeListNames,
  namesNeededBy
} from '#/json-api/change-values.js'
import { describePeople } from '#/plugins/people-directory.js'
import {
  relationshipTypes,
  updateFrequencies
} from '#/reference-data/code-lists.js'
import { findRecordNames } from '#/repositories/record-names.js'
import { listReferenceValues } from '#/repositories/reference-values.js'

const CODE_LISTS = Object.freeze({
  [codeListNames.updateFrequencies]: updateFrequencies,
  [codeListNames.relationshipTypes]: relationshipTypes
})

const NOT_A_PERSON = Object.freeze({
  name: null,
  status: directoryStatuses.notFound
})

function namesOf(values) {
  return new Map(values.map(({ code, name }) => [code, name]))
}

async function referenceNames(db, references) {
  const lists = await Promise.all(
    [...references.keys()].map(async (listName) => [
      listName,
      namesOf(CODE_LISTS[listName] ?? (await listReferenceValues(db, listName)))
    ])
  )
  return new Map(lists)
}

async function recordNames(db, records) {
  const named = await Promise.all(
    [...records].map(async ([collectionName, ids]) => [
      collectionName,
      await findRecordNames(db, collectionName, ids)
    ])
  )
  return new Map(named)
}

function isEntraObjectId(id) {
  return typeof id === 'string' && LOWER_CASE_UUID_PATTERN.test(id)
}

async function peopleDetails(request, needs) {
  const entraObjectIds = await findRecordNames(
    request.db,
    collectionNames.people,
    needs.personIds
  )
  const details = await describePeople(
    request,
    [...needs.entraObjectIds, ...entraObjectIds.values()].filter(
      isEntraObjectId
    )
  )
  return { entraObjectIds, details }
}

export async function changeNamesFor(request, entries, action) {
  const needs = namesNeededBy(entries)
  const [references, records, people] = await Promise.all([
    referenceNames(request.db, needs.references),
    recordNames(request.db, needs.records),
    peopleDetails(request, needs)
  ])
  const { entraObjectIds, details } = people

  auditPersonalDataProvided(request, {
    action,
    subject: 'directoryUsers',
    ids: [...details]
      .filter(([, { status }]) => status === directoryStatuses.found)
      .map(([entraObjectId]) => entraObjectId)
  })

  return {
    reference: (listName, code) => references.get(listName).get(code) ?? code,
    record: (collectionName, id) =>
      records.get(collectionName).get(id) ?? NAME_NOT_AVAILABLE,
    person: (personId) =>
      details.get(entraObjectIds.get(personId))?.name ?? NAME_NOT_AVAILABLE,
    user: (entraObjectId) => details.get(entraObjectId) ?? NOT_A_PERSON
  }
}
