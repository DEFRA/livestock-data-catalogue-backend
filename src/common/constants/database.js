// Compares text ignoring case, and keeps accents different (data model,
// section 4). MongoDB uses a collation index only when the operation names
// the same collation, so every query that checks a name ignoring case, and
// every sort by title or name, uses this one, as do the indexes.
export const CASE_INSENSITIVE_COLLATION = Object.freeze({
  locale: 'en',
  strength: 2
})

// The order of an index key or a sort
export const sortOrder = Object.freeze({ ascending: 1, descending: -1 })

// MongoDB's error code when a write would break a unique index
export const DUPLICATE_KEY_ERROR_CODE = 11000
