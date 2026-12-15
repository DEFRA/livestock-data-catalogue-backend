import { logSecurityEvent } from '#/common/helpers/logging/security-event.js'
import { errorObject, jsonApiError } from '#/json-api/errors.js'

const ONE_STRONG_REVISION_TAG = /^"([1-9]\d{0,9})"$/

export function withEntityTag(response, revision) {
  return response.etag(String(revision), { vary: false })
}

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

export function revisionMismatchError(request) {
  logSecurityEvent(request, {
    reason: 'ERR_REVISION_MISMATCH',
    message: 'A change was refused because it was made against an old revision'
  })
  return jsonApiError([errorObject('REVISION_MISMATCH')])
}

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
