# 7. Search data assets in MongoDB on precomputed words

- Status: proposed (BD9). It becomes accepted when the team agrees the backend plan's decisions (step 0.1)
- Date: 2 December 2026
- Jira: [LDATSPR-20](https://eaflood.atlassian.net/browse/LDATSPR-20)

## Context

Journey 1 lets everyone search the catalogue's published and deprecated data assets. The prototype's tested rules are: every search word must match the start of a word in the title, a keyword or the description, ignoring case ("move" finds "movement", but "old" doesn't find "holding"). Title matches come first, then keyword matches, then description matches, each by title. Filters and facet counts go with the search words, and drafts and retired data assets are never found or counted (rules, sections 9 and 10).

The catalogue holds hundreds of data assets in Phase 1, not millions. The service runs on CDP with MongoDB. CDP's documentation doesn't mention MongoDB Atlas Search.

## Decision

Search runs in MongoDB, on word lists the service works out whenever a data asset's title, description or keywords are saved.

- `systemSearchWords` holds every distinct word in the title, description and keyword names, and has a multikey index. `systemSearchTitleWords` and `systemSearchKeywordWords` hold the title's and keywords' words, for ranking only. Words are normalised to Unicode NFC and lower-cased (en-GB), and anything that isn't a letter, a combining mark or a number separates them (`src/domain/search-words.js`).
- Search terms are tidied the same way. Each search word becomes an anchored, escaped prefix pattern (`^word`), and every word must match one of `systemSearchWords`. The words hold only letters, marks and numbers, and are escaped as well, so no user text reaches a regular expression or a query operator. A case-sensitive anchored prefix pattern can use the index.
- The rank (title, then keywords, then the rest) is worked out in the aggregation from the title and keyword words, and results are sorted by rank, then by title with the case-insensitive collation the title index uses.
- Facets are one more aggregation: the published and deprecated data assets the search words find, then for each filter, the other filters, grouped by the filter's field, with each value's name looked up.
- Every query has `maxTimeMS`. Pages are limited to 100 data assets; the total and the facets count every matching data asset, which the catalogue's size bounds. The tests check the plans use the indexes rather than scanning the collection.
- "Recently updated" sorts by Modification Date, then by title with the same collation, so it has its own index with that collation, `idx_dataAssets_publicationStateCode_modificationDate_titleName`. The data model's `idx_dataAssets_publicationStateCode_modificationDate` has no collation, so it can't serve a query that names one.

## Consequences

Good:

- No dependency CDP doesn't offer, and no second store to keep in step.
- The prototype's tested matching and ranking, exactly, in one place.
- Small: the words are saved with the data asset in the same write, so a search never sees a half-saved change.

Bad:

- Matching is by word starts only: no stemming, no spelling tolerance and no relevance beyond the 3 ranks. That's what journey 1 tested, and what users were shown.
- Every word list must be worked out again when a title, description or keyword name changes. Renaming a keyword (not in Phase 1) would need every data asset that has it saved again.
- Counting facets reads every matching data asset. With hundreds that's quick; with many thousands it would need a look at the plans, or precomputed counts.

## Alternatives considered

- **MongoDB Atlas Search.** Better relevance and spelling tolerance, but CDP's documentation doesn't offer it, and it adds an index outside the database's transactions.
- **A MongoDB text index (`$text`).** It stems words and has its own relevance score, so matching and ranking would differ from what journey 1 tested, and it can't match the start of a word.
- **A case-insensitive regular expression over the text.** It can't use an index and would match the middle of words.

## Sources

- [MongoDB: `$regex` and index use](https://www.mongodb.com/docs/manual/reference/operator/query/regex/#index-use)
- [MongoDB: collation](https://www.mongodb.com/docs/manual/reference/collation/)
- Backend plan: decision BD9, the rules (sections 9 and 10), the API design (section 4.4) and the data model (sections 3.10 and 4)
- Prototype journey 1 plan, criteria 1 to 9
