export const convictValidatePositiveInteger = {
  name: 'positive-integer',
  coerce: Number,
  validate: function validatePositiveInteger(value) {
    if (!Number.isInteger(value) || value < 1) {
      throw new Error('must be a whole number of 1 or more')
    }
  }
}
