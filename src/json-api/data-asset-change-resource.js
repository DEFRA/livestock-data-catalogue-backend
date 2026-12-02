import { shownChange } from '#/json-api/change-values.js'

// A change history entry as a JSON:API resource (API, section 6.1; A9). It
// has no address of its own, so no `links.self` and no `Location` (A7).

const DATA_ASSET_CHANGES = 'dataAssetChanges'

/**
 * A change history entry, as the history page and an action's response
 * show it: the kind of change, who made it, by name, and the role they
 * acted in, when, and each changed member and list item with its old and
 * new values, with codes and IDs turned into names.
 * @param {{ id: string, changeTypeCode: string, madeByRoleCode: string, attributeChanges: object[], itemChanges: object[], systemCreatedDateTime: Date, systemCreatedByUserId: string }} entry
 *   as stored, with internal IDs as text
 * @param {{ identifier: string, names: import('#/json-api/change-values.js').ChangeNames }} context
 *   the data asset's identifier, and the names to show
 * @returns {object}
 */
export function dataAssetChangeResource(entry, { identifier, names }) {
  const { attributeChanges, itemChanges, madeBy } = shownChange(entry, names)

  return {
    type: DATA_ASSET_CHANGES,
    id: entry.id,
    attributes: {
      changeTypeCode: entry.changeTypeCode,
      madeByRoleCode: entry.madeByRoleCode,
      madeByName: madeBy.name,
      attributeChanges,
      itemChanges
    },
    relationships: {
      dataAsset: { data: { type: 'dataAssets', id: identifier } }
    },
    meta: {
      systemCreatedDateTime: entry.systemCreatedDateTime.toISOString(),
      madeByDirectoryStatus: madeBy.status
    }
  }
}
