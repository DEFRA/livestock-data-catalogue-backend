const GUID_PATTERN =
  /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i

const SCOPE_NAME_PATTERN = /^[\w.-]+$/

export const convictValidateOptionalGuid = {
  name: 'optional-guid',
  validate: function validateOptionalGuid(value) {
    if (value !== '' && !GUID_PATTERN.test(value)) {
      throw new Error('must be a GUID or empty')
    }
  }
}

export const convictValidateScopeName = {
  name: 'scope-name',
  validate: function validateScopeName(value) {
    if (typeof value !== 'string' || !SCOPE_NAME_PATTERN.test(value)) {
      throw new Error(
        'must be a single scope name using letters, digits, ".", "_" or "-"'
      )
    }
  }
}

export const convictValidateGuidList = {
  name: 'guid-list',
  coerce: (value) =>
    value
      .split(',')
      .map((clientId) => clientId.trim())
      .filter((clientId) => clientId !== ''),
  validate: function validateGuidList(value) {
    if (
      !Array.isArray(value) ||
      !value.every((clientId) => GUID_PATTERN.test(clientId))
    ) {
      throw new Error('must be a list of GUIDs separated by commas, or empty')
    }
  }
}
