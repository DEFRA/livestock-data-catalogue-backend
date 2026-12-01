// A whole number of 1 or more, such as a limit. Unlike convict's `nat`, text
// such as "30abc" is refused rather than read as 30.
export const convictValidatePositiveInteger = {
  name: 'positive-integer',
  coerce: (value) => Number(value),
  validate: function validatePositiveInteger(value) {
    if (!Number.isInteger(value) || value < 1) {
      throw new Error('must be a whole number of 1 or more')
    }
  }
}
