import { logSecurityEvent } from '#/common/helpers/logging/security-event.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'

// Exactly one strong entity tag holding a revision number, such as "7".
// Refusing `*`, weak tags and lists of tags, which RFC 9110 would accept, is
// deliberate, so every change is checked against a revision the user saw
// (ADR 0003). Revisions never get near 10 digits.
const ONE_STRONG_REVISION_TAG = /^"([1-9]\d{0,9})"$/

/**
 * Sets a response's `ETag` to a record's revision, such as `"7"`: a strong
 * tag that stays the same whatever the content encoding (ADR 0003).
 * @param {import('@hapi/hapi').ResponseObject} response
 * @param {number} revision the record's `systemRevisionNumber`
 * @returns {import('@hapi/hapi').ResponseObject}
 */
export function withEntityTag(response, revision) {
  return response.etag(String(revision), { vary: false })
}

/**
 * Whether a read's `If-None-Match` holds the record's current revision, so
 * it can be answered 304 with no body. Hapi would answer 304 itself, but
 * only after the handler has built the whole response, so a route that
 * reads people's names or records who received them asks first. Tags are
 * compared as Hapi compares them: strongly, in a list separated by commas.
 * @param {import('@hapi/hapi').Request} request
 * @param {number} currentRevision the record's `systemRevisionNumber` now
 * @returns {boolean}
 */
export function isNotModified(request, currentRevision) {
  const ifNoneMatch = request.headers['if-none-match']

  return (
    ifNoneMatch !== undefined &&
    ifNoneMatch
      .split(',')
      .map((entityTag) => entityTag.trim())
      .includes(`"${currentRevision}"`)
  )
}

/**
 * The error for a change made against a revision that isn't the record's
 * latest: 412 REVISION_MISMATCH. It's logged as a security event, because
 * a request with a stale or forged revision is a conflict someone may need
 * to look into (API, section 9).
 * @param {import('@hapi/hapi').Request} request
 */
export function revisionMismatchError(request) {
  logSecurityEvent(request, {
    reason: 'ERR_REVISION_MISMATCH',
    message: 'A change was refused because it was made against an old revision'
  })
  return jsonApiError([errorObject('REVISION_MISMATCH')])
}

/**
 * The revision a change was made against, from its `If-Match` header, when
 * it's the record's current revision (ADR 0003). Without `If-Match`: 428
 * REVISION_REQUIRED. Anything other than one strong entity tag holding the
 * current revision: 412 REVISION_MISMATCH.
 * @param {import('@hapi/hapi').Request} request
 * @param {number} currentRevision the record's `systemRevisionNumber` now
 * @returns {number}
 */
export function matchingRevision(request, currentRevision) {
  const ifMatch = request.headers['if-match']

  if (ifMatch === undefined) {
    throw jsonApiError([errorObject('REVISION_REQUIRED')])
  }

  const revision = Number(ONE_STRONG_REVISION_TAG.exec(ifMatch)?.[1])

  if (revision !== currentRevision) {
    throw revisionMismatchError(request)
  }

  return revision
}
