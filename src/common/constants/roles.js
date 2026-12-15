export const roles = Object.freeze({
  catalogueUser: 'CatalogueUser',
  administrator: 'Administrator',
  dataSteward: 'DataSteward',
  dataOwner: 'DataOwner'
})

export const catalogueRoles = Object.freeze([
  roles.catalogueUser,
  roles.dataSteward,
  roles.administrator
])

export const everyone = catalogueRoles

export function catalogueRolesOf(userRoles) {
  return catalogueRoles.filter((role) => userRoles.includes(role))
}
