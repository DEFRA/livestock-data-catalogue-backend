// What the service counts with `@defra/cdp-metrics`, which CDP sends to
// CloudWatch (service plan, section 11): how often data assets are
// published, and how often a material change sends a published one back
// to Draft. Each is a count of 1, with no dimensions, so no identifier or
// anything about a user ever reaches a metric.

/** The names of the service's own metrics. */
export const metricNames = Object.freeze({
  published: 'dataAssetPublished',
  returnedToDraft: 'dataAssetReturnedToDraft'
})

// The library catches and logs its own failures, so a metric is sent
// without waiting for it and never fails a request
function count(request, name) {
  request.metrics.counter(name, 1)
}

/**
 * Counts a data asset published.
 * @param {import('@hapi/hapi').Request} request
 */
export function countPublication(request) {
  count(request, metricNames.published)
}

/**
 * Counts a published data asset sent back to Draft by a material change
 * (rules, section 4.1), if this change did.
 * @param {import('@hapi/hapi').Request} request
 * @param {{ returnedToDraft: boolean }} effect what the change did to the
 *   publication state
 */
export function countReturnToDraft(request, { returnedToDraft }) {
  if (returnedToDraft) {
    count(request, metricNames.returnedToDraft)
  }
}
