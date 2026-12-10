# 8. Apply one-off data changes at start-up

- Status: proposed. It becomes accepted when the team agrees it
- Date: 10 December 2026
- Jira: [LDATSPR-68](https://eaflood.atlassian.net/browse/LDATSPR-68)

## Context

On 8 December 2026 the data architect gave us a workbook of starting records (LDATSPR-69), and changed 2 of our reference lists. We need to do 2 things once in every environment:

- remove 3 categories (CATTLE, PIGS and SHEEP) that `dev` had already seeded, because seeding only adds values and never removes one (data model, section 7)
- add the starting organisations, delivery group, data service, information assets, keywords and a sample data asset

Neither fits the existing start-up seeding. A draft data asset is hard-deleted with its change history (S05), so "add it if it's missing" on every start-up would bring a sample data asset back after a data steward or administrator deleted it. And CDP has no way to run a one-off job or migration against a tenant's MongoDB: the service starts, sets up its own database and listens.

## Decision

The service applies **named one-off data changes at start-up**, once each, and records that it has.

- **A change** is a name and a function in code, in an ordered list ([src/database/one-off-changes.js](../../src/database/one-off-changes.js)). The names start with the year and month, such as `2026-12-remove-replaced-categories`.
- **They're recorded in a support collection, `databaseChanges`,** with a `$jsonSchema` validator (`_id`, `name`, `appliedDateTime`) and a unique index on `name`.
- **`setUpDatabase` runs them** under the existing set-up lock, after the collections, indexes, reference values and identifier sequence are set up. Each change whose name isn't recorded runs, in order, and then its name is recorded and logged at info. Only one instance does it at a time because of the lock.
- **Each change must also be safe to run again,** in case start-up stops after it runs and before its name is recorded. The starting records look for each record by name first.
- **A change that fails stops start-up,** with its error, as the rest of set-up does. It isn't recorded, so it runs again on the next start, and no later change runs before it.
- **The first 2 changes are** `2026-12-remove-replaced-categories` and `2026-12-add-starting-records`.
  - The first removes CATTLE, PIGS and SHEEP only if the category was seeded (created by `system`) and no data asset's `categoryCodes` has it. It logs at info which it removed and at warn which it kept, and why. It removes no other reference value.
  - The second adds each starting record only if no record of its kind has the same name, ignoring case, and never changes one that exists, whether seeded or added by a user: it links to it. It uses the same repositories as the API, so records are made as the API makes them, created by `system`. The sample data asset is a Draft with no governance assignments, because there's no person to assign, and its one change history entry is made by the service itself (`madeByRoleCode: SYSTEM`).

### Rules

- **Never edit or remove a change once it has run in a shared environment.** Add a new one, with a new name: the environments where it already ran won't run it again, so an edited change would leave environments different from each other.
- A change uses the repositories and domain code the API uses where it can, and never writes a person's name or other personal data.
- Starting records are public organisational metadata. Data in a change is committed as given, but tests use made-up data.

## Consequences

Good:

- A deleted sample data asset stays deleted, and every environment gets the same records once.
- No new dependency, and nothing outside the service to run or forget.
- A change is code, so it's reviewed, tested against a real MongoDB and versioned with the release.

Bad:

- A one-off change runs on whichever instance starts first, in the same start-up that serves traffic, so a slow or failing change delays or stops a release. Changes must stay small.
- A change that was wrong and has run can only be put right by a new change.
- Removing a category leaves its code in the change history of data assets that used it earlier: the history shows the code instead of a name. A category that a data asset uses now is kept.

## Alternatives considered

- **`migrate-mongo`, or another migration tool.** It does this job well, but it's a new dependency, with its own collection, command line and lifecycle, for 2 changes. It would also need a way to run on CDP, which has no job runner. Rejected for now. It can replace this when there are many changes.
- **Seeding the starting records on every start-up, like the reference lists.** Rejected because of hard deletes: the sample data asset would come back every time. The same goes for a "re-add the missing categories" rule.
- **A flag in configuration, such as `SEED_STARTING_RECORDS`.** It would have to be turned on once, then off, in each environment by hand, and CDP can't promise it's off after the first start.
- **Adding the records by hand through the API.** The workbook has 29 records, and no one is registered yet to make them: a catalogue administrator would have to do it in every environment.

## Sources

- The data architect's starting-records workbook of 8 December 2026, and his questions on [LDATSPR-69](https://eaflood.atlassian.net/browse/LDATSPR-69)
- Backend data model, section 7 (start-up set-up and seeding)
- [ADR 0004](./0004-change-history-and-audit.md): the change history, and hard deletes of never-published drafts
