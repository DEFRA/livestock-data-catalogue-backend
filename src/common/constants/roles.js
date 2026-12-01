// App roles defined on the API's Microsoft Entra ID App Registration. The
// values must match the role values there exactly, because Entra puts them in
// the access token's `roles` claim and routes check them with
// `auth.access.scope`.
export const roles = Object.freeze({
  catalogueUser: 'CatalogueUser',
  administrator: 'Administrator',
  dataSteward: 'DataSteward',
  // Gives nothing in Phase 1 (BQ9): no route admits it
  dataOwner: 'DataOwner'
})

// The roles that give access to the catalogue (U1)
export const catalogueRoles = Object.freeze([
  roles.catalogueUser,
  roles.dataSteward,
  roles.administrator
])

/**
 * The "everyone" marker for a route's `auth.access.scope`: any one of the
 * catalogue roles. A signed-in user with none of them, or with only
 * `DataOwner`, gets 403. Every route other than `GET /health` must name its
 * roles or use this marker, or the service won't start.
 */
export const everyone = catalogueRoles

/**
 * The user's catalogue roles, leaving out any other role, such as `DataOwner`.
 * @param {string[]} userRoles
 * @returns {string[]}
 */
export function catalogueRolesOf(userRoles) {
  return catalogueRoles.filter((role) => userRoles.includes(role))
}
