import { errorObject, jsonApiError } from '#/json-api/errors.js'

// The publication checks as the API shows them (rules, section 8; A7):
// each with its stable code, the story's words and the member that fixes
// it, so the UI can link to the question that answers it.

const PUBLICATION_CHECKS = 'publicationChecks'

/**
 * One outstanding publication check, or a recommendation, as the API
 * shows it.
 * @param {{ code: string, message: string, member: string }} check from
 *   src/domain/publication-checks.js
 * @returns {{ code: string, detail: string, member: string }}
 */
export function publicationCheckItem({ code, message, member }) {
  return { code, detail: message, member }
}

/**
 * A data asset's outstanding publication checks and recommendations, as a
 * JSON:API resource, identified by the data asset's identifier. It has no
 * address of its own beyond the one it's read from, so no `links.self`.
 * @param {string} identifier the data asset's identifier
 * @param {{ outstanding: object[], recommendations: object[] }} checks
 * @returns {object}
 */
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

/**
 * 409 with every outstanding publication check, one error each, in the
 * story's words, naming the member that fixes it in `meta.member`, because
 * that member isn't in the request (S26; A7).
 * @param {{ code: string, message: string, member: string }[]} outstanding
 */
export function outstandingChecksError(outstanding) {
  return jsonApiError(
    outstanding.map(({ code, message, member }) =>
      errorObject(code, { detail: message, meta: { member } })
    )
  )
}
