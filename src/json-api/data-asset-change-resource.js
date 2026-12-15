import { shownChange } from '#/json-api/change-values.js'

const DATA_ASSET_CHANGES = 'dataAssetChanges'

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
