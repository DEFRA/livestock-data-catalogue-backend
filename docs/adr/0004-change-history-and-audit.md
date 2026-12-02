# 4. Keep a change history and send audit events

- Status: proposed (BD6). It becomes accepted when the team agrees the backend plan's decisions (step 0.1)
- Date: 1 December 2026
- Jira: [LDATSPR-12](https://eaflood.atlassian.net/browse/LDATSPR-12)

## Context

The catalogue must record who changed what (CAT-NFR-025). Data stewards and catalogue administrators see a data asset's change history on its "View change history" page, as the prototype shows. The data architect asked to keep the change history as it is (Q43), and defined what's material (Q28): "a mandatory or publication-checked field, a governance or custodian assignment, the publication or lifecycle state, or a distribution". Each entry shows "Made by: [name], [role]".

Defra's logging standard and CDP expect changes to records to reach the Security Operations Centre (SOC) as audit events. CDP's audit stream, through `@defra/cdp-auditing`, is written once to a bucket that services can't read, with no retention policy, and tenants can't read it in ext-test or production. So it can't feed the history page.

## Decision

Every saved change to a catalogue record sends an audit event through `@defra/cdp-auditing`, for the SOC. That includes deleting a draft, and changes to organisations, delivery groups, people, keywords, information assets, data services and reference values. Every material change to a data asset, and every Publish, Deprecate and Retire action, is also written as an entry in the `dataAssetChanges` collection, for the history page, in the same request.

- **What "material" means is defined once,** in `src/domain/material-changes.js`. The same definition decides both the change history and the return to Draft, so they can never disagree. The OpenAPI document marks each material member with `x-material: true`.
- **A history entry records** who made the change (their Microsoft Entra ID Object ID), the role they acted in (catalogue administrator or data steward), when, the kind of change (CREATED, CHANGED, PUBLISHED, RETURNED_TO_DRAFT, DEPRECATED or RETIRED), each changed member with its full old and new values, and each item added, removed, changed or withdrawn in a list (A9). A person is held only by their internal ID or Object ID, never by name.
- **The history page** reads entries newest first, in pages, from `GET /v1/data-assets/{dataAssetIdentifier}/changes`, for people who manage the data asset. The API turns codes and IDs into names when it shows them, and reads people's names from Entra ID at that moment (ADR 0005).
- **An audit event holds IDs only:** the action, the resource type and ID, the user's Object ID, the role they acted in, the time and, for a material change, the names of the changed members. Never names, email addresses, values or free text.
- **The data asset and its history entry are written in one MongoDB transaction.** If CDP's MongoDB can't run transactions (BQ7), the service writes the data asset first, then the entry, and logs an error, still sending the audit event, if the second write fails. If MongoDB can't say whether a commit was saved, the service looks for the data asset before it answers, and only says the change was saved if it was.
- **Audit events share the logs' destination,** standard output, through the audit plugin and `@defra/cdp-auditing`'s `setAuditDestination`, so their lines never interleave, and have their own level, so they're written whatever `LOG_LEVEL` is. Security events (refused tokens, roles and objects, and rate limits reached) are sent as audit events too, holding IDs only.
- Saving the same values again writes no entry and sends no event. Deleting a draft that was never published removes its history with it (S05), so the deletion's audit event is then the only record of the draft. Nothing else removes entries.

## Consequences

Good:

- The history page works in every environment, because the service owns the data it reads.
- The SOC gets a write-once record of every change, with nothing personal beyond IDs.
- One definition of "material", so a change can never return a data asset to Draft without a history entry, or the other way round.

Bad:

- Material changes are stored twice, in 2 places with different rules, and both must be tested.
- Entries keep full old and new values, so free text that someone entered stays in the history. How long entries, people's records and audit events are kept, and how one person's data is erased, is still open (BQ15) and goes into the DPIA before production.
- A transaction per change needs a MongoDB replica set, locally and in tests as well as on CDP.

## Alternatives considered

- **Audit events only.** The service can't read them back, and tenants can't read them in ext-test or production, so there would be no history page.
- **The history only, with no audit events.** The SOC would get nothing, against Defra's logging standard.
- **MongoDB change streams, or rebuilding the data asset from events (event sourcing).** More moving parts than the need justifies, and the history must record the role the user acted in, which only the request knows.
- **Storing a full copy of the data asset on each change.** Simple to write, but large, and the page would have to work out what changed each time it's shown.

## Sources

- [CDP: auditing](https://github.com/DEFRA/cdp-documentation/blob/main/how-to/auditing.md)
- Catalogue requirements CAT-NFR-025 and CAT-NFR-026, and the data architect's answers Q28 and Q43 on [LDAT-252](https://eaflood.atlassian.net/browse/LDAT-252)
- Defra logging standard
- Backend plan: decision BD6, audit finding A9, the rules (section 4), the API design (section 9) and the data model (section 3.11)
