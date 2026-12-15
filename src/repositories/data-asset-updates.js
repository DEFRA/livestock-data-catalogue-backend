import { CHANGEABLE_MEMBERS } from '#/domain/data-asset-changes.js'
import { publicationStates } from '#/reference-data/internal-codes.js'
import { addDataAssetChanges } from '#/repositories/data-asset-changes.js'
import {
  toStoredEntry,
  toStoredFields
} from '#/repositories/data-asset-documents.js'
import {
  PUBLICATION_STATE,
  TITLE_NAME,
  dataAssetOutcomes,
  dataAssets,
  toShownDataAsset,
  writeAndConfirm
} from '#/repositories/data-asset-store.js'
import { isDuplicateKeyOn } from '#/repositories/duplicate-keys.js'
import { idFromText, idToText, newId } from '#/repositories/ids.js'
import { updateAtRevision } from '#/repositories/system-attributes.js'

const NEXT_REVISION = 1

const CHANGEABLE_FIELDS = new Set([
  ...CHANGEABLE_MEMBERS.map(({ field }) => field),
  PUBLICATION_STATE,
  'systemSearchWords',
  'systemSearchTitleWords',
  'systemSearchKeywordWords'
])
const REMOVABLE_FIELDS = new Set(
  CHANGEABLE_MEMBERS.map(({ field }) => field).filter(
    (field) => field !== TITLE_NAME && field !== 'description'
  )
)

function assertChangeable(set, unset) {
  if (
    !Object.keys(set).every((field) => CHANGEABLE_FIELDS.has(field)) ||
    !unset.every((field) => REMOVABLE_FIELDS.has(field))
  ) {
    throw new TypeError(
      "A change can only set or remove a data asset's details"
    )
  }
  if (
    set[PUBLICATION_STATE] !== undefined &&
    set[PUBLICATION_STATE] !== publicationStates.draft
  ) {
    throw new TypeError('A change can only send a data asset back to Draft')
  }
}

function isUpdated(written) {
  return written.outcome === dataAssetOutcomes.updated
}

export async function saveDataAssetUpdate(
  database,
  { id, revision, update, entries, userId, now }
) {
  const { db } = database
  const internalId = idFromText(id)
  const storedEntries = entries.map(toStoredEntry)

  const { outcome, document } = await writeAndConfirm(database, {
    id: internalId,
    ifUnknown: {
      savedWhenFound: true,
      changes: isUpdated,
      filter: {
        _id: internalId,
        systemRevisionNumber: revision + NEXT_REVISION,
        systemUpdatedByUserId: userId,
        systemUpdatedDateTime: now
      }
    },
    writes: {
      write: (session) =>
        updateAtRevision(dataAssets(db), {
          id: internalId,
          revision,
          update,
          userId,
          now,
          session
        }),
      followUp: async (session, written) => {
        if (isUpdated(written) && storedEntries.length > 0) {
          await addDataAssetChanges(db, internalId, storedEntries, {
            session
          })
        }
      }
    }
  })

  return document
    ? {
        outcome,
        dataAsset: toShownDataAsset(document)
      }
    : { outcome }
}

export async function changeDataAsset(
  database,
  { set, unset, today, ...change }
) {
  assertChangeable(set, unset)

  const update = {
    $set: { ...toStoredFields(set), metadataDate: today },
    ...(unset.length > 0 && {
      $unset: Object.fromEntries(unset.map((field) => [field, '']))
    })
  }

  try {
    return await saveDataAssetUpdate(database, { ...change, update })
  } catch (error) {
    if (isDuplicateKeyOn(error, TITLE_NAME)) {
      return { outcome: dataAssetOutcomes.titleNameInUse }
    }
    throw error
  }
}

export function itemsUpdate(update, { today, returnedToDraft }) {
  return {
    ...update,
    $set: {
      ...update.$set,
      metadataDate: today,
      ...(returnedToDraft && { [PUBLICATION_STATE]: publicationStates.draft })
    }
  }
}

export async function addDataAssetRelationship(
  database,
  { relationship, today, returnedToDraft, ...change }
) {
  const { id, targetResourceIdentifier, relationshipTypeCode, description } =
    relationship
  if (
    typeof targetResourceIdentifier !== 'string' ||
    typeof relationshipTypeCode !== 'string' ||
    !['string', 'undefined'].includes(typeof description)
  ) {
    throw new TypeError(
      "A relationship's target, type and description are text"
    )
  }

  const item = {
    _id: idFromText(id),
    targetResourceIdentifier,
    relationshipTypeCode,
    ...(description !== undefined && { description })
  }

  return saveDataAssetUpdate(database, {
    ...change,
    update: itemsUpdate(
      { $push: { relationships: item } },
      { today, returnedToDraft }
    )
  })
}

export function newRelationshipId() {
  return idToText(newId())
}

export async function removeDataAssetRelationship(
  database,
  { relationshipId, today, returnedToDraft, ...change }
) {
  return saveDataAssetUpdate(database, {
    ...change,
    update: itemsUpdate(
      { $pull: { relationships: { _id: idFromText(relationshipId) } } },
      { today, returnedToDraft }
    )
  })
}
