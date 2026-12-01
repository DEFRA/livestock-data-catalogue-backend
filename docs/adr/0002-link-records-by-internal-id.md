# 2. Link records by internal ID

- Status: proposed (BD2). It becomes accepted when the team agrees the backend plan's decisions (step 0.1)
- Date: 1 December 2026
- Jira: [LDATSPR-12](https://eaflood.atlassian.net/browse/LDATSPR-12)

## Context

The Phase 1 logical data model V0.11 uses business keys: an organisation is keyed by its name, a delivery group by its name, a person by name and email address, and a data asset holds "Organisation Name" to say who owns it. The stories let organisations, delivery groups and data assets be renamed (S01, S04, S05), and S07 says "Renaming a Delivery Group keeps its links".

If every document held the business key of what it links to, each rename would have to update every document that links to it, in the same transaction. S01 says "Internal identifiers are left to the development team", and the data architect answered on LDAT-235 (answer 4): "The build should link records by internal identifiers and enforce the names as unique constraints, so a rename is a single update and the links survive."

People are a special case: since S03 was updated on 20 November 2026, the catalogue holds only a person's Microsoft Entra ID Object ID and organisation, and reads their name from Entra ID (ADR 0005).

## Decision

Every record links to another core record by that record's internal ID, and names are kept unique by indexes.

- Each MongoDB document has an `_id` holding a UUID (version 4, from `crypto.randomUUID`), stored as a BSON UUID. Distributions, governance assignments, custodians and relationships embedded in a data asset each get their own `_id` too, so one can be changed or removed safely even after a rename.
- A link to a core record is a field named `<logical name>Id` holding the target's `_id`, for example `organisationId`. The data architect agreed the `Id` term on 26 November 2026 (BQ2).
- A link to a reference value holds its code, for example `domainCode`, because codes never change.
- Names, titles and codes stay unique through unique indexes. Names are unique ignoring case, with a collation index of strength 2.
- In the API, a data asset is addressed and linked by its identifier (`DA11111`), which never changes (S05). Every other record is addressed and linked by its internal ID, and a reference value by its code.
- A data asset that links to another data asset holds its identifier, which survives renames.

## Consequences

Good:

- A rename is one update to one document, and every link survives it.
- Unique indexes make 2 saves of the same name at the same moment impossible.
- Internal IDs carry no meaning, so they reveal nothing.

Bad:

- To show a linked record's name, the service reads that record. Responses carry IDs, and the frontend uses `include` or the record lists to show names.
- Internal IDs are long and mean nothing to people, so they mustn't appear in pages, only in addresses and forms behind the scenes.
- The physical model differs from V0.11's business keys. The backend plan's data model maps each field back to its V0.11 name.

## Alternatives considered

- **Business keys, as in V0.11.** Readable, but every rename becomes a multi-document update and a chance to leave a broken link.
- **MongoDB ObjectIds.** Built in, but LADU-DATA-001 names the system-generated Id a UUID, and ObjectIds reveal when a record was created.
- **The data asset identifier pattern for every record.** Readable codes for organisations and people would need sequences and rules no story asks for.

## Sources

- Phase 1 logical data model V0.11 and the data architect's answer 4 on [LDAT-235](https://eaflood.atlassian.net/browse/LDAT-235)
- LADU-DATA-001, Livestock Data Naming Standards, and our review of it (Id: system-generated UUID)
- [MongoDB: collation](https://www.mongodb.com/docs/manual/reference/collation/)
- Backend plan: decision BD2, the data model (sections 1 and 2) and questions BQ1 to BQ3
