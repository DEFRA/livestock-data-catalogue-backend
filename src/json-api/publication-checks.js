import { errorObject, jsonApiError } from '#/json-api/errors.js'

const PUBLICATION_CHECKS = 'publicationChecks'

export function publicationCheckItem({ code, message, member }) {
  return { code, detail: message, member }
}

export function publicationChecksResource(
  identifier,
  { outstanding, recommendations }
) {
  return {
    type: PUBLICATION_CHECKS,
    id: identifier,
    attributes: {
      outstandingChecks: outstanding.map(publicationCheckItem),
      recommendations: recommendations.map(publicationCheckItem)
    }
  }
}

export function outstandingChecksError(outstanding) {
  return jsonApiError(
    outstanding.map(({ code, message, member }) =>
      errorObject(code, { detail: message, meta: { member } })
    )
  )
}
