import { logSecurityEvent } from '#/common/helpers/logging/security-event.js'
import {
  describeValidationProblems,
  validationError
} from '#/json-api/validation-errors.js'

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
