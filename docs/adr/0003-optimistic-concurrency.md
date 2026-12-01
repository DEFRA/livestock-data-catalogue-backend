# 3. Optimistic concurrency with ETag and If-Match

- Status: proposed (BD7). It becomes accepted when the team agrees the backend plan's decisions (step 0.1)
- Date: 1 December 2026
- Jira: [LDATSPR-12](https://eaflood.atlassian.net/browse/LDATSPR-12)

## Context

Two people can open the same data asset at once: a data steward and a catalogue administrator, or 2 data stewards. Without a check, the one who saves second silently overwrites the other's change. The prototype didn't need a check, because each session had its own copy of the data.

A data asset's distributions, governance assignments, data custodians and relationships are embedded in its MongoDB document (ADR 0002 and the data model). They have no document of their own, and a change to any of them is a change to the data asset: it can be material, can send a published data asset back to Draft, and changes what the publication checks (S26) see.

## Decision

Every change is conditional on the revision the user last read, using HTTP's conditional requests, and everything under a data asset's address shares the data asset's entity tag.

- Each resource that can change has a revision number, `systemRevisionNumber`: 1 on create, plus 1 on every saved change. Its responses carry it as a strong entity tag, for example `ETag: "7"`. The tag is the same whatever the content encoding: compressing a response mustn't change it (Hapi's `etag()` adds `-gzip` unless told not to vary).
- Every change (PATCH, DELETE, and POST to a data asset's parts and actions) must send exactly that value in `If-Match`. Without it, the API answers 428 `REVISION_REQUIRED`. If someone else has saved since, it answers 412 `REVISION_MISMATCH`, and the frontend asks the user to look at the latest version. Anything other than one strong entity tag also gets 412. RFC 9110's strong comparison refuses a weak tag such as `W/"7"`. Refusing `*` and lists of tags, which RFC 9110 would accept, is our own deliberate rule, so every change is checked against a revision the user actually saw.
- **The shared entity tag.** Everything under `/v1/data-assets/{dataAssetIdentifier}` shares the data asset's entity tag: its distributions, governance assignments, custodians, relationships, publication checks, change history and the Publish, Deprecate and Retire actions. `If-Match` on any part is compared with the data asset's revision, and every response's `ETag`, including a 201 from an action, is the data asset's new revision. The OpenAPI document says so on every such operation.
- The check and the write are one atomic step: the update's filter includes the revision the client sent, so if another save got there first, nothing is written.
- Saving the same values again changes nothing: no new revision and no change history entry (prototype decision D40).
- Organisations and delivery groups have their own revisions and entity tags. Creating a record in a collection (a new organisation, keyword or reference value) needs no `If-Match`, because there's nothing to compare with.

## Consequences

Good:

- No change is ever silently lost. A user who's been overtaken is told and sees the latest version.
- One rule for every part of a data asset: the frontend keeps one entity tag per data asset and sends it with every change on its pages.
- Standard HTTP (RFC 9110), which tools and reviewers already understand.

Bad:

- Sharing the tag is our own extension of RFC 9110, which compares an entity tag with the representation at the request's own address. So is refusing `If-Match: *` and lists of tags. Both are documented here and in the OpenAPI document.
- A change to one part, such as a distribution, means another user editing a different part of the same data asset gets 412 and must reload, even though their changes don't overlap. With few editors for each data asset, this is rare and safe.
- Every client must keep and send the entity tag, and handle 412 and 428.

## Alternatives considered

- **Last write wins.** Simplest, but changes are lost without anyone knowing.
- **An entity tag for each part.** Distributions and the other parts have no representation of their own to compare with, and a change to one part can change what the others mean (publication checks, return to Draft), so separate tags would let 2 users make an inconsistent data asset.
- **Locks while a user edits (pessimistic).** Locks would need timeouts and a way to break them, and a user who walks away would block everyone else.
- **An entity tag from a hash of the representation.** It would differ for each user, because responses depend on who asks (permissions, hidden relationships), so it can't be compared on the server.

## Sources

- [RFC 9110, conditional requests](https://www.rfc-editor.org/rfc/rfc9110#name-conditional-requests) and [RFC 6585](https://www.rfc-editor.org/rfc/rfc6585#section-3) (428 Precondition Required)
- [JSON:API 1.1](https://jsonapi.org/format/)
- [MongoDB: findOneAndUpdate](https://www.mongodb.com/docs/manual/reference/method/db.collection.findOneAndUpdate/)
- Backend plan: decision BD7, audit finding A6, the API design (section 4.6) and the data model (section 6)
