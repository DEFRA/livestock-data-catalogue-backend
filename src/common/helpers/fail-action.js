import { logSecurityEvent } from '#/common/helpers/logging/security-event.js'
import {
  describeValidationProblems,
  validationError
} from '#/json-api/validation-errors.js'

/**
 * Hapi's `failAction` for request validation. It answers with JSON:API
 * errors, and logs only each failing path and Joi's error type: Joi's message
 * can include the value sent, which may be personal data (threat model T35).
 * @param {import('@hapi/hapi').Request} request
 * @param {import('@hapi/hapi').ResponseToolkit} _h
 * @param {import('@hapi/boom').Boom & { details?: object[] }} error
 */
export function failAction(request, _h, error) {
  const source = error.output?.payload?.validation?.source

  logSecurityEvent(request, {
    reason: 'ERR_VALIDATION_FAILED',
    message: 'Request validation failed',
    fields: {
      validation: {
        source,
        problems: describeValidationProblems(error.details)
      }
    }
  })

  throw validationError(source, error.details)
}
