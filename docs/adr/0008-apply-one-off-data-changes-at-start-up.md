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
- **`setUpDatabase` runs them** under the existing set-up lock, after the collections, indexes, reference values and identifier sequence are set up. Each change whose name isn't recorded runs, in order, and then its name is recorded and logged at info, with how long it took. A warning says when all the changes take more than 30 seconds.
- **The lock narrows the window; idempotency is the guarantee.** The set-up lock expires after a minute and isn't renewed while the changes run, so a slow run can overlap another instance's. So each change must be safe to run again, and twice at once: the starting records look for each record by name first, and the unique indexes refuse a second. A failed or raced run can leave a gap in the data asset identifiers (one is issued before the data asset is saved). That is accepted: identifiers are never reused.
- **A change that fails stops start-up,** with its error, as the rest of set-up does. It isn't recorded, so it runs again on the next start.
- **A change that needs current validators waits for them.** If MongoDB refuses to update a collection's validator (BQ7), the collection keeps its old one, which could refuse what the change writes: before this release, the data services validator needed an endpoint and the change history's didn't know `SYSTEM`. So each change declares the collections whose current validators it needs. If any is among the collections whose validator couldn't be updated, the change is skipped, not recorded, and one warning names it and the collections, so it's tried again on a later start and the service still starts. The category removal needs none. A skipped change doesn't stop the others, so a change that relies on an earlier one must check for it itself.
- **Each applied change is logged, not sent as an audit event.** `@defra/cdp-auditing`'s helper in this service (`src/common/helpers/logging/audit-events.js`) builds an event from a request: the user's Entra Object ID, their role and the trace ID. A start-up change has no request and no user, so using it would mean a made-up request, or a second way of auditing, and the audit destination is set by a plugin that may not be registered yet at this point. So the change's name, how long it took and the counts of what it added are logged at info, with the starting records' public names and, at warn, whether an existing record a user added was linked to, never who. The records themselves show where they came from: created by `system`, with a `SYSTEM` entry in the change history.
- **The first 2 changes are** `2026-12-remove-replaced-categories` and `2026-12-add-starting-records`.
  - The first removes CATTLE, PIGS and SHEEP only if the category was seeded (created by `system`) and no data asset's `categoryCodes` has it. It logs at info which it removed and at warn which it kept, and why, and at error if a data asset started using one in the moment after it was removed. It removes no other reference value.
  - The second adds each starting record only if no record of its kind has the same name, ignoring case, and never changes one that exists, whether seeded or added by a user: it links to it, and says so at info. It uses the same repositories as the API, so records are made as the API makes them, created by `system`. The sample data asset is a Draft with no governance assignments, because there's no person to assign, and its one change history entry is made by the service itself (`madeByRoleCode: SYSTEM`). It links to the information asset "Livestock Unique Identifiers" by name, but only if an existing one with that name has the same security classification and retention period (otherwise it warns, links to nothing and still adds the data asset), and has one custodian from 11 December 2026.

### Rules

- **Never edit or remove a change once it has run in a shared environment.** Add a new one, with a new name: the environments where it already ran won't run it again, so an edited change would leave environments different from each other.
- A change uses the repositories and domain code the API uses where it can, and never writes a person's name or other personal data.
- Starting records are public organisational metadata. Data in a change is committed as given, but tests use made-up data.

### Corrections made before a change's first shared run

- **11 December 2026:** `2026-12-add-starting-records` was corrected in place for the data architect's workbook v0.2 (LDATSPR-69): the information asset "Livestock Unique Identifiers", and the sample data asset's link to it, valid from date and custodian. This was allowed because the change had **not run in any shared environment**: the CDP Portal's deployment history on 11 December 2026 showed one backend deployment, 0.2.0 to dev on 23 November 2026, which failed; one-off changes arrived in 0.19.0, and nothing was running in any environment. A developer's local database that already ran the change **won't get the new data**: the change is recorded, so it isn't run again, and removing only its `databaseChanges` entry would add the new information asset but skip the existing sample data asset (it is found by title and left as it is), which would never get its link, valid from date or custodian. Such a database must either be dropped, or have the sample Draft data asset deleted (through the API, as a catalogue administrator) **and** the `databaseChanges` entry `2026-12-add-starting-records` removed. Once a change has run in a shared environment, this rule applies: add a new change instead.

## Consequences

Good:

- A deleted sample data asset stays deleted, and every environment gets the same records once.
- No new dependency, and nothing outside the service to run or forget.
- A change is code, so it's reviewed, tested against a real MongoDB and versioned with the release.

Bad:

- A one-off change runs on whichever instance starts first, in the same start-up that serves traffic, so a slow or failing change delays or stops a release. Changes must stay small.
- The set-up lock isn't renewed, so a change slower than about a minute can overlap another instance's run. Idempotency, not the lock, is what keeps the data right.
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
