export const metricNames = Object.freeze({
  published: 'dataAssetPublished',
  returnedToDraft: 'dataAssetReturnedToDraft'
})

function count(request, name) {
  request.metrics.counter(name, 1)
}

export function countPublication(request) {
  count(request, metricNames.published)
}

export function countReturnToDraft(request, { returnedToDraft }) {
  if (returnedToDraft) {
    count(request, metricNames.returnedToDraft)
  }
}
