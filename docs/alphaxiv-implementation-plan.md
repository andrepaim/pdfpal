# Integrating alphaXiv into PDFPal

Desktop preview · 30 December 2026 · Rebased on the Windows and Linux beta.17 release

**Goal.** A reader can find a relevant paper through their alphaXiv account, recognize work already in the current project, and open a selected paper in PDFPal with the correct version, collection and searchable pages. The same import path serves personalized recommendations, saved bookmarks and suggestions from a paper.

[Prior research and live tests](alphaxiv-integration-analysis.md) · [Work packages](#delivery-plan) · [API contracts](#local-api-contract) · [Release checks](#verification-and-release)

## Implementation status

**AX-03 through AX-08 are implemented for preview.** The [reader guide](reader-guide.md#alphaxiv-preview) describes the shipped controls. Connect is the opt-in switch. An explicit click on For You starts the first feed request. UI previews are transient and each submitted topic search is fresh. The SDK uses a new stateless transport for each action. The downloader rejects redirects. The project retains a paused Discover batch while the source dialog is closed.

**AX-09 validation.** Authenticated read-only checks with the production adapter confirmed all three schemas and returned feed and folder samples. The public metadata and PDF path resolved and downloaded a known v7 paper. Loopback browser callbacks, refresh, private entries, multi-folder review and recovery are covered by fixtures. Live end-user OAuth, native browser routing, real-account relevance and the voluntary reader pilot remain open. The checklists below describe the design and validation targets, including follow-up work.


**AX-01 · Authenticated MCP samples verified.** The [developer check](../scripts/alphaxiv-check.mjs) and a one-time private-folder test verified the three planned reads with a personal API key. The authenticated handshake negotiated `2025-11-25`. The SDK listed 45 tools. None had “similar” or “neighbor” in its name. All three planned tools were present, with no unknown required parameters or declared output schemas. The summary confirms the following contracts.

| MCP tool | Input observed | Authenticated result |
|---|---|---|
| `get_for_you_feed` | Optional integer `limit` | JSON in a text block. Three entries under `papers`, each with a string `universal_paper_id`. No metadata on the sampled first entry. |
| `list_library` | Optional boolean `include_papers` and array `paper_ids_or_urls` | JSON in a text block for both calls. Four folders. The first had string `folder_id`, `name`, `type` and `sharing_status`, null `parent_id` and numeric `paper_count`. With papers requested the first also had boolean `papers_truncated` and an empty `papers` array. The initial sample contained no bookmarks. A temporary unshared folder then returned one public paper with string fields `universal_paper_id`, `title`, `type` and `publication_date`. |
| `discover_papers` | Required array `keywords`, string `question`, number `difficulty`. Optional strings `prioritize`, `published_after`, `published_before`. | One approved question at difficulty 3 returned ranked plain text. All 16 IDs were distinct arXiv IDs, each paired with an alphaXiv abstract link in the same order. Descriptions span multiple lines. Do not cap parsing at 15 results. |

**Bookmark verification.** For *Attention Is All You Need*, the bookmark had `type: "public"`, the versionless work ID `1706.03762` and a date-only value from 2017. The publication date does not identify a PDF revision. Resolve the revision before import. Only consider explicitly public entries for external metadata. Private and unknown types remain excluded. The private-upload discriminator was not sampled.

With `paper_ids_or_urls`, the result also included a `paper_membership` array. Each sampled row had a `universal_paper_id` and an `in_folders` list of objects containing `folder_id`, `name` and `type`. Membership was empty before the test, included the test folder after saving, and was empty after cleanup. The original folders and counts were unchanged. The temporary write and cleanup ran separately with permission. The developer command and proposed app integration remain read-only.

**Parsing.** Decode JSON text explicitly for feed and library results. For discovery, use the ordered `[ID=…]` markers with matching links, allowing multiline previews. Do not rely on `structuredContent`. The [tests](../test/unit/alphaxiv-check.test.ts) reproduce the observed formats with synthetic values. Overlapping folders, truncation, failures and alternate structured output remain synthetic cases. The search succeeded without establishing a quota threshold or the web reader's exact similarity ranking.

The [public check](#running-the-contract-check) confirmed the advertised registration, authorization code, PKCE S256, refresh and revocation capabilities. Desktop OAuth registration, redirect acceptance and renewal still need an interactive test in AX-03.

**AX-02 · Implemented.** [Identity parsing](../src/core/paper-identity.ts) separates work and revision, including legacy arXiv identifiers. Recognized alphaXiv links to arXiv works resolve directly to arXiv. Pinned requests reject a mismatched destination. Matching file hashes reuse one source per project on URL import, including concurrent aliases. A missing managed file can be restored from identical bytes. Refetching a known arXiv source with changed bytes requires a separate import. Existing duplicates are left untouched. The desktop CLI retains its explicit duplicate option. See [identity tests](../test/unit/paper-identity.test.ts) and [import tests](../test/integration/alphaxiv-import.test.ts).

A public manual check of *Attention Is All You Need* returned 2,128,686 bytes for v1 and 2,215,244 for v7. The v7 PDF from arXiv matched the alphaXiv-hosted asset. No account data was used.

### Running the contract check

Run from the checkout with Node 22 and development dependencies installed. The command never starts PDFPal or opens a library.

| Command | What it does |
|---|---|
| `npm run check:alphaxiv -- --public` | Read the two public OAuth metadata documents. No key needed. |
| `npm run check:alphaxiv` | Prompt for a temporary personal [MCP/API key](https://www.alphaxiv.org/settings/api-keys) in an interactive terminal with echo disabled. Initialize MCP, list tools, request three For You entries, list folders, then request their available bookmark entries. |
| `npm run check:alphaxiv -- --discover` | Repeat those checks and submit the fixed example topic question below once. Run only when willing to use alphaXiv assistant quota. |

The authenticated check reads the account's folder contents in memory, including any private item metadata the provider returns. It downloads no PDFs and sends no inputs to a separate model or metadata service. The summary contains counts, allowlisted field names, data types and status flags. Share only the JSON summary. Never paste the key in chat, a command line or a file in the checkout. Revoke a disposable key in alphaXiv after testing.

`sampled` means the requested calls returned data. Inspect the reported shapes before implementing parsers. `review-text` means only text markers could be counted. `skipped-schema` means the checker could not safely construct the expected request. `partial` means at least one check is unresolved. The checker reports `returnedEntries` and `publicEntries` across all folders and the field types of the first available paper. If a folder lacks the expected paper array or truncation flag, the checker reports `unexpected-bookmarks`.

## Scope and decisions

| User experience | Implementation for the first release | Boundary to show in the UI |
|---|---|---|
| **Add source → Discover → For You** | Call `get_for_you_feed` and preserve the provider's order. Match against the active project locally. | The account feed can be seeded for new users. It is shared across projects. |
| **Add source → Discover → Saved** | Call `list_library` and import selected public papers into one project and optional collection. | One-way copy. Folders may be incomplete. Imported sources remain local when the account disconnects, subject to existing PDFPal sync settings. |
| **Related → Similar** | Offer an editable, paper-based topic search with `discover_papers`. Label results **Topic matches from alphaXiv**. | This operation uses assistant quota. Provide **Open on alphaXiv** for the web reader's own suggestions. |

These are the only three MCP tools enabled initially. The [MCP reference](https://www.alphaxiv.org/docs/mcp) documents no paper-ID-to-neighbors tool. The [web reader](https://www.alphaxiv.org/pdf/1706.03762) and the [HTTP similarity response](https://api.alphaxiv.org/papers/v3/1706.03762/similar-papers?limit=3) matched in the earlier spot check. Keep direct alphaXiv HTTP reads outside this implementation. Revisit exact neighbors if a supported tool or third-party HTTP agreement becomes available. Never silently substitute one ranking for the other.

MCP supplies the recommendations and bookmarks. Public arXiv metadata and PDFs come from arXiv with separate disclosure. No new PDFPal cloud service, reading-agent tools, alphaXiv writes, private uploads, annotations, background polling, or automatic folder mirroring. Defer Hot, following researchers, and local reranking until readers try the three core workflows.

## What the reader sees

### Personalized suggestions

1. Open **Discover** inside the current project's Add source dialog. Show the destination project, a collection picker, and the two tabs. Leave catalog search, URL, upload and Kindle usable without connecting. Explain the connection before opening a system browser.
2. On the first explicit visit to **For You**, request 20 entries. Show the last successful fetch time and **Refresh**. Match existing papers immediately. Resolve remaining public arXiv metadata in one batch if enabled. Update cards in place so delayed responses never change rank or selection.
3. Each card shows the available title, authors, first publication year, revision, short abstract, origin, project status, and one primary action. Support **Add**, **Open existing**, **Review version**, or **View on alphaXiv**. Never fabricate an explanation for why alphaXiv picked a paper.
4. Offer a local **Hide papers in this project** toggle. Keep different or uncertain revisions visible for review. Distinguish an empty remote feed, all items hidden, and missing metadata. Where appropriate offer **Browse Saved**, **Show existing**, or **Search catalog**.
5. The [feed contract](https://www.alphaxiv.org/docs/mcp) provides ordered IDs and a single page, with a limit from 1 to 200. If the reader requests more, fetch a larger first page, e.g. 50, and replace the previous snapshot. Inform the reader that results may change. No infinite scroll. A refresh can return the previous list while alphaXiv rebuilds it.

### Saved bookmarks

1. Fetch the folder tree with `list_library({})`. Show nesting, sharing state and total counts. Identify folders by opaque ID, including when two names are identical. Do not guess a folder ID from a translated label.
2. On **Show papers**, make one `list_library({include_papers:true})` call. The documented request covers every folder. Filter by selected folder IDs in the backend. Reuse the snapshot across folder switches. Make exact folder selection the default and offer **Include subfolders** explicitly. Guard against missing parents and cycles.
3. Show one row per work across selected folders with all matching labels. Preserve different explicit revisions as choices. Display the number of unique, eligible works separately from total folder memberships. Select none initially. **Select visible** affects only eligible rows in the displayed selection. Clear hidden selections when the reader changes filters.
4. Honor `papers_truncated`. Show, for example, “Showing the 50 most recently published papers out of 83. Older papers you saved recently may be missing.” The cutoff is by publication date. There is no documented cursor. Offer **Add by URL** for missing items. Membership checks for up to 50 already-known IDs cannot enumerate unseen bookmarks.
5. Select a destination and review totals for new papers, existing ones, versions needing attention, and unsupported items. Keep private uploads out of remote metadata and download requests. Show the omitted count. Only import public works whose PDF identity can be verified. Never create folders, mark papers read or remove a bookmark on alphaXiv.
6. Show per-item progress and final counts. Allow **Stop after current paper**, **Retry failed**, **Open imported**, and **Done**. Keep successes on partial failure. Explain that retrying will recheck the project. Reopening Saved should reflect imports immediately.

### Similar papers in the reader

- Retain the existing **References** and **Citing** tabs with their independent providers and refresh behavior. Selecting **Similar** opens a local form. No remote query on mount, tab switch, typing or changing the page.
- For a recognized public work, offer an editable English question derived from the public title and editable keywords taken verbatim from the question or title. For an unrecognized upload start blank. Never auto-fill from filenames, private notes, selections, PDF body or chat. Show exactly what will be sent and the quota notice.
- A reader viewing *Attention Is All You Need* might submit the following request after editing the draft.

```json
{
  "question": "Which papers study relative position representations in self-attention?",
  "keywords": ["relative position representations", "self-attention"],
  "difficulty": 3
}
```

- One explicit **Find papers** action issues one search. Offer **Recent** and **Foundational** as optional preferences mapping to `recency` and `historical`. Omit `prioritize` by default. Preserve the returned ranking, remove the seed by work ID and collapse duplicates. Show a warning when identity is unknown. Do not attach the seed ID as an invented tool argument.
- Opening a card can show a preview. Adding it keeps the current PDF, page, selection and chat intact. Only **Open** navigates. A result in both Similar and Citing keeps both meanings. Similarity never creates a citation edge.
- On quota exhaustion, retain Saved, For You and the two existing citation views. Offer a user-initiated link to alphaXiv for a recognized paper. Cancelling a search stops waiting locally and may still consume remote quota.

## Delivery plan

Each row is a reviewable change. The first end-to-end milestone is one Saved bookmark opened in the reader. Use that path to settle authentication, metadata and import before adding ranking and bulk controls. Keep changes behind a default-off local feature flag during the [current beta](reader-beta-and-retrieval-plan.md).

| Package | Depends on | Work | Exit condition |
|---|---|---|---|
| AX-01 · Verify the contract | — | Run an opt-in account check for OAuth, tool schemas, examples and quota behavior. Define sanitized fixtures. | Real response formats and access limits are recorded for each tool tested. Unsupported capabilities can be turned off individually. |
| AX-02 · Paper identity | — | Implement the work/revision parser, fix explicit version rewriting, make imports duplicate-safe and add regression tests. | Same file from two providers creates one source in the project. A different revision cannot replace an annotated file. |
| AX-03 · MCP connection | AX-01 | Add the backend client, OAuth lifecycle, protected storage and per-tool availability. | Connect, cancel, refresh and disconnect work in a packaged desktop build. No token reaches React or an assistant. |
| AX-04 · Resolve candidates | AX-01, AX-02 | Validate tool results, match local works, resolve arXiv metadata, handle other IDs and define the shared card. | Mixed input stays in order, private items never leave the service, missing items remain visible. |
| AX-05 · One bookmark | AX-03, AX-04 | Add Discover, Saved folder picker, single-paper review, guarded download and source import. | Import a selected work, open its local file, search a known passage, disconnect and reopen offline. |
| AX-06 · For You | AX-05 | Add first-page retrieval, hydration, refresh, filtering and project status. | Feed matches provider order, including after metadata arrives out of order. No per-item MCP queries. |
| AX-07 · Similar | AX-05 | Add the reader form, quota disclosure, ranked search and seed exclusion. | One submission yields reviewable topic matches. Opening the panel alone makes zero discovery calls. |
| AX-08 · Multiple bookmarks | AX-05 | Add folder union, visible selection, sequential imports, progress, cancellation and retries. | An interrupted mixed batch can be rerun without duplicate sources or remote mutations. |
| AX-09 · Release review | AX-06, AX-07, AX-08 | Run the verification matrix, packaged checks and a small reader pilot. Document data flows and limitations. | All supported paths pass. Turn on only the capabilities proven on each platform. |

AX-03 and AX-04 can proceed with the verified API-key samples. AX-06 through AX-08 are independent after the single-bookmark milestone. Use synthetic fixtures while access is unavailable and keep unverified paths out of general release.

### AX-01 checklist

- [x] Verify authentication with a temporary personal API key and inspect the tool list and three input schemas.
- [x] Sample the feed, folder list and library with papers requested. Record the observed JSON-text format and empty bookmark result.
- [x] Verify the public bookmark fields, publication date format, membership lookup and cleanup. Keep private uploads excluded and test overlap and truncation synthetically.
- [x] Verify one discovery result with explicit quota consent and record the observed text structure.
- [ ] AX-03 follow-up. Verify desktop OAuth registration, callback and renewal. Before distribution, check caching, display, attribution, distribution and quota terms against the [alphaXiv terms](https://www.alphaxiv.org/terms) and [privacy policy](https://www.alphaxiv.org/privacy). Keep example responses synthetic or stripped of credentials, account data, private content and real folder identifiers.

## Implementation design

### Modules and ownership

| Location | Responsibility |
|---|---|
| New `src/shared/alphaxiv.ts` | Strict Zod schemas and inferred types for the local API. No SDK types or secrets in renderer contracts. |
| New `src/core/alphaxiv/{client,auth,normalize,discovery}.ts` | Typed MCP methods, credential lifecycle, per-tool parsers, transient caches, project matching and candidate issuance. Inject transport, clock and credential store for tests. |
| New `src/core/{paper-identity,arxiv-metadata}.ts` | Pure URL/ID parser and separately rate-limited public arXiv metadata adapter. Share parsing with [research](../src/core/research.ts) and [PDF resolution](../src/core/pdf.ts). |
| [Sources](../src/core/sources.ts) and [desktop CLI imports](../src/server/cli.ts) | Extract reusable duplicate checks and prepared PDF commit logic. Keep CLI receipts and explicit duplicate override working. |
| New `src/server/alphaxiv.ts`, [app](../src/server/app.ts) and [runtime](../src/server/runtime.ts) | Register typed routes once per library, own cancellation and close resources before the database closes. Pass the existing library revision callback. |
| [Desktop main](../desktop/src/main.mjs), [backend](../desktop/src/backend.mjs), [vault](../desktop/src/chatgpt/vault.mjs) | Separate alphaXiv vault and a narrowly typed service bridge. Reuse the cloud vault message pattern with provider-specific errors. |
| [Frontend API](../frontend/src/lib/api.ts) and new `frontend/src/components/alphaxiv/` | Typed calls with cancellation. Shared connection panel, candidate card, folder picker, review and progress components. |
| [Add source](../frontend/src/components/SearchPaperModal.tsx), [project view](../frontend/src/pages/ProjectView.tsx), [Related](../frontend/src/components/RelatedPanel.tsx) | Mount Discover and Similar. Current project `onAdded` closes the dialog after one source. Add a separate refresh callback so multi-select survives. Keep existing search intact and correct the OpenAlex attribution. |

### Connection lifecycle

1. Instantiate a lazy client per PDFPal runtime. Use a maintained TypeScript MCP SDK compatible with Node 22 and the staged Electron runtime. Verify the pinned package, ESM imports, lockfiles and abort support in AX-01. The [server](https://www.alphaxiv.org/docs/mcp) uses stateless Streamable HTTP at `https://api.alphaxiv.org/mcp/v1`, SSE replies and protocol negotiation. No browser-to-provider requests or local MCP server are required.
2. Use OAuth in the system browser. Validate the [protected resource](https://api.alphaxiv.org/.well-known/oauth-protected-resource/mcp/v1) and [issuer](https://api.alphaxiv.org/.well-known/oauth-authorization-server/auth). Follow [MCP authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) and [RFC 8252](https://www.rfc-editor.org/rfc/rfc8252). Use PKCE S256, state and resource binding. Prefer a short-lived, single-use loopback listener on a random local port with an exact callback path. Close it on cancellation, expiry or completion. Test Windows and macOS callback handling. Do not relax the existing Fastify origin checks.
3. Use separate encrypted storage under the desktop profile, scoped by library identity. Keep credentials in memory for a standalone browser session unless protected storage is available. Validate browser-to-loopback routing in WSL before claiming support. A session-only API key supplied directly to a developer harness is a temporary pilot option. Keep it out of command arguments, app config, logs, inherited agent environments and the renderer.
4. After authorization, negotiate the protocol and verify the three input schemas. Deny every other tool locally even if the credential has wider permissions. Validate again on reconnect. A missing tool disables just its view. No generic MCP proxy, prompt-driven tool selection or changes to [assistant isolation](../src/core/agents.ts).
5. Serialize token renewal. On an expired credential, refresh once and retry a safe read at most once. Require a new submission for an uncertain quota-bearing search. On invalid grant return **Reconnect**. Treat authorization failures separately from assistant quota errors.
6. On disconnect, invalidate the local connection generation first. Cancel searches, stop scheduling imports, clear server and renderer caches, remove credentials and request token revocation when supported. If revocation fails, explain how to revoke access remotely. An already committed PDF remains. Ignore late responses from previous generations. Apply the same isolation on account switch and library recovery.

### Local API contract

Proposed routes under `/api/alphaxiv`. Use the same-origin Fastify boundary, typed JSON bodies and `Cache-Control: no-store`. Keep queries, paper IDs, private folder names and OAuth material out of logged URLs. Treat all remote titles, snippets and links as untrusted data. Only render plain text and constructed HTTPS links.

| Method and route | Input | Result |
|---|---|---|
| GET `/status` | None | Local state, connection generation, enabled capabilities and metadata preference. No outbound call. |
| POST `/connect`, `/cancel-connect`, `/disconnect` | Connection action and attempt ID where applicable | Start, cancel or end the flow. Return local status. Open the login URL via a trusted launcher or a one-use local redirect. |
| POST `/preferences` | `resolvePublicMetadata` | Store the user's choice per connection. Default to disabled until disclosed and chosen. |
| POST `/feed` | `projectId, limit, refresh` | Ordered candidates, timestamp, requested limit and warnings. |
| POST `/folders` | `refresh` | Folder tree, counts and sharing state. |
| POST `/saved` | `projectId, folderIds, includeChildren, refresh` | Unique visible works, folder labels, per-folder counts, truncation and omitted counts. |
| POST `/similar` | `projectId, sourceId, question, keywords, priority?` | Ranked topic matches, provider and query warnings. Resolve the project/source internally. Only approved search fields go to MCP. |
| POST `/resolve` | `projectId, candidateIds` | Updated cards in request order. Use for incremental metadata or explicit revision lookup before import. |
| POST `/import` | `projectId, collectionId?, candidateId, revision, operationId, keepBoth?` | One compact result with status, source ID where available, pages, extraction status and stable error code. |
| POST `/import-status` | `projectId, operationId` | Running, completed, failed or unknown for the current runtime. Recheck the library on unknown. |

The renderer receives a transient candidate handle, work ID, optional verified revision, title, authors, first publication date, abstract preview, provider rank, origin, folder labels, local matches and eligibility. Keep provider raw payloads and download targets server-side. Use discriminated states for `ready`, `needs_lookup`, `existing`, `review_version`, `link_only` and `unavailable`. A handle is bound to the library, connection generation, project, work and version. Reject stale or mismatched handles with a request to refresh. Never accept a client-supplied PDF URL through this endpoint.

### Resolving recommendations into papers

1. **Normalize.** Parse validated structured results when available. Otherwise use isolated format-specific parsers for JSON text or documented ranked text with ID markers. Check tool-level errors even on HTTP 200. Distinguish an explicit empty result from an unknown format. Do not use a model to repair IDs. If visibility is uncertain for a bookmark, withhold it from external resolution.
2. **Match locally.** Query only required source columns for the selected project. [SourceService.list](../src/core/sources.ts) currently selects full rows, including extracted text. Avoid loading the entire library on a feed request. Match work/revision IDs from verified URLs and file hashes when available. Always recompute project status after local changes.
3. **Hydrate.** The feed contains IDs, including non-arXiv entries. Explain that arXiv will receive the public IDs being looked up. With consent, fetch only missing public arXiv metadata via the [Atom API](https://info.arxiv.org/help/api/user-manual.html), using `id_list` and an explicit `max_results`. Coalesce requests in batches of up to 50 with a single scheduler respecting [arXiv limits](https://info.arxiv.org/help/api/tou.html). Map by ID and restore rank. On partial failure retain available information. Without automatic lookup, offer **Load details** for a selected public item, making the external request clear.
4. **Handle other items.** Offer a validated alphaXiv link when the public destination is known. Never derive an arXiv PDF from an alphaXiv slug, blog, private upload, ambiguous title, or unverified URL. Keep missing or withdrawn records distinct when the provider supplies that information. An unresolved item cannot be imported automatically.
5. **Cache transiently.** Suggested initial values are five minutes for feed and folder snapshots, ten minutes for submitted searches and 30 minutes for metadata and candidate handles. Bound the number of snapshots and handles, expire on disconnect, and keep active imports pinned until they finish. A cache hit must not reuse a different project's badges or folder selection. No background refresh. Keep the previous successful snapshot visible with its timestamp on recoverable errors.

### Source integrity and batch recovery

- **Identity.** Accept validated modern and legacy arXiv identifiers and known alphaXiv and arXiv URL forms, including asset URLs. Validate hostname and full path, preserve explicit version suffixes and strip only known extensions or tracking data. Keep work ID distinct from revision. Fix `rewritePdfUrl` dropping `vN` on arXiv abstract and HTML URLs. Inspect both resolved URL and original location. For a historical mismatch, trust neither an old requested revision nor an unversioned redirect as proof of the bytes.
- **Preflight.** Revalidate exact project and collection IDs. For an existing verified revision with a usable local file, offer **Open existing**. A metadata-only source or missing file needs a repair path. An unknown revision or a different revision gets a review choice. Require explicit **Keep both** for a different file. A title alone must never merge works. Resolve an unversioned bookmark to the latest available arXiv revision and show it before download.
- **Download.** Construct a versioned arXiv PDF URL server-side. Bound download time, size and redirects. Enforce allowed hosts at each hop and check PDF bytes. Do not send alphaXiv headers, fetch arbitrary HTML or call title lookup providers as a side effect. Pass the confirmed title and URL to the existing import logic. Start with the current 25 MiB upload limit. Enforce it while streaming and explain it for larger papers.
- **Commit.** Use the existing file lease and transaction around storage, source insert and indexing. Repeat the project, collection, revision and project-scoped hash checks under the lease, including stale or moved collections. Reuse an identical file without changing its collection, progress or annotations. Roll back and clean new files on failure. A valid PDF with no text gets **Saved · no searchable text**. Reuse these checks for ordinary paper URL additions so reversing the import order is also safe. Retain the CLI's explicit duplicate override.
- **Operation handling.** Process one selected work at a time. Freeze destination and revisions at review. Give each attempt a UUID. A repeated UUID with the same input returns the in-flight or completed result. Reject changed arguments. Keep bounded in-memory receipts, never evict running ones, and use a fresh UUID only for an explicit retry after a known failure or reconciliation. Do not instantiate a second [CLI operations manager](../src/core/cli-operations.ts) because its constructor interrupts existing running receipts.
- **Interruption.** Maintain the queue above the modal while the project is open. Closing the modal allows the current item to settle and pauses further work. Clear pending work on navigation or disconnect. If the response is lost, query status. After a restart, reopen Saved and reconcile by revision and hash before resubmitting. No automatic cross-restart queue in v1. Report a changed version for renewed review.
- **Refresh.** Increment the existing [library revision](../frontend/src/components/LibraryChanges.tsx) after each new commit. Update the active view immediately and refresh project totals without discarding edits. Reuse the standard source schema, trash, backups and indexing. No new SQLite migration or sync fields are needed for this design. Normal [sync rules](../src/shared/sync/schema.ts) still apply to imported source metadata and opted-in file transfers. Never persist provider folders, recommendations or queries as source metadata.

## Verification and release

### Failure handling

Handle provider errors inside the adapter. Return allowlisted codes and safe UI messages. The existing generic Fastify error handler can pass through exception text. Never pass raw provider errors, OAuth callback URLs, prompts or response bodies into that handler.

| Failure | Reader experience | Recovery |
|---|---|---|
| Token revoked, connection lost | Reconnect button, hide private results on revoked access | Invalidate the connection and reauthorize. Prevent old requests repopulating the UI. |
| Missing tool, unsupported format | Affected tab unavailable | Preserve the other views. Capture a synthetic regression fixture after manual investigation. |
| Rate limit or outage | Show wait time if available and last successful data for this connection | Respect Retry-After. No automatic retry loop or resubmission of paid searches. |
| Assistant quota exhausted | Explain why topic discovery stopped | Continue independent feeds and library reads. Keep OpenAlex and citation browsing available. |
| Metadata service down | Partial cards with ID and origin | Retry metadata independently of MCP. Never silently change provider order. |
| PDF missing, too large or extraction fails | Per-item reason, direct public link if safe | Continue remaining selections. Retry only failed items. |
| Stale destination or expired candidate | Pause for a new review | Never file in the root collection as a silent fallback. |

### Tests to add

Use [temporary libraries](../test/helpers/test-utils.ts), fake clocks and mocked upstream calls throughout automated tests. Do not require a real account, installed assistant or live papers in CI.

| Suite | Required coverage |
|---|---|
| `test/unit/paper-identity.test.ts` | Abstract, PDF, HTML, asset and legacy URLs, query strings, malformed IDs, deceptive hosts, pinned revisions, ambiguous historical links. |
| `test/unit/alphaxiv-*.test.ts` | SSE framing and tool errors, text/JSON output, unknown formats, paged tool listing, denied tools, cache expiry, mixed IDs, unexpected metadata order, empty results, repeated works, partial batches and quota errors. |
| `test/integration/alphaxiv.test.ts` | Fastify origin checks, OAuth state and callback replay, token renewal serialization, cancellation, stale handles, revoked accounts, switched libraries, no outbound traffic when disabled, no credentials in diagnostics or backup data. |
| `test/integration/alphaxiv-import.test.ts` | Both provider import orders, parallel requests, conflicting UUIDs, exact duplicates, alternate versions, missing files, no extracted text, destination moved mid-download, rollback, duplicate-safe retry, shutdown and restart. Verify managed file, row counts, chunks, search, annotations and collection. |
| `frontend/e2e/alphaxiv.spec.ts` | Keyboard navigation and focus, connected and disconnected flows, For You rank and filtering, nested and truncated folders, bulk review, pause and partial failure, quota notice, no search on tab open, reader position and chat preserved after adding. |
| `desktop/test/` | Vault isolation and unavailability, opening trusted authorization URLs, cancellation while quitting, packaged asset/dependency inclusion, recovery-library separation. |

### Walkthroughs that must pass

1. **For You.** Given results A, B, C with B already in the project and metadata arriving C then A, display A, B, C. Hiding existing papers leaves A, C. A second project has independent status. No project titles or local reading activity go to alphaXiv during a feed fetch.
2. **Similar.** Open *Attention Is All You Need* on page 5. Show the form and make no alphaXiv query. Submit once. A fixture containing the seed, a second paper twice and a third paper yields two ranked alternatives. Add one and stay on page 5. Under quota failure, Saved remains usable.
3. **Saved.** Simulate 83 memberships in one folder with 50 returned, plus a second folder containing an overlapping bookmark, an existing local source and a private upload. Show truncation and correct unique counts. Select three eligible new works. Fail one download. Retry it and finish with exactly three additions. Repeat the original selection and add zero duplicates.
4. **Trust boundary.** Disconnect during a slow request, reconnect as another account, then let the old response finish. Previous cards, folder labels and pending actions must stay gone. Previously imported PDFs still open offline. Inspect outgoing requests and confirm only the three approved MCP tools, disclosed metadata lookups and selected downloads were used during discovery.
5. **Baseline.** With the flag off, run the original URL, file upload, Kindle, OpenAlex, references, citing papers, CLI and reader-chat paths. Confirm no provider calls or new connection prompts. The intentional version and duplicate fixes remain covered independently.

### Build and pilot checklist

- [ ] Run `npm run typecheck`, `npm test`, `npm run build`, `npm exec --workspace frontend -- playwright test`, `npm --prefix desktop test`, `npm run test:package` and `node scripts/check-secrets.mjs`. Check the dependency tree and notices. Update `package-lock.json` and `desktop/runtime-lock.json` for runtime dependencies. Include any new desktop modules in [staging](../desktop/scripts/stage.mjs).
- [ ] Run packaged Windows acceptance and a macOS smoke test where available. Verify standalone browser and WSL authorization separately. Report untested combinations explicitly. Keep sign-in optional and avoid changing desktop release versions in feature work.
- [ ] With consent, repeat the three workflows against a test account. Compare the first 20 feed IDs and order near the same time, noting asynchronous refresh. Check folder counts and actual visibility. Judge topic relevance against the user's question, not equality with the web Similar ranking.
- [ ] Compare first-five relevance and time to the first useful page with existing catalog and citation search. Ask whether a discovered paper led to a reading session, question, highlight or note. Include mixed-interest and new accounts. Record the fraction of results usable as PDFs, duplicate attempts, failed imports and quota surprises in a consented pilot. No new production telemetry.
- [ ] Reject release on cross-account leakage, unintended external requests, duplicate commits, changed existing annotations, silent truncation or hidden assistant usage. Disable a failing capability independently. Turning off the feature must stop remote activity and leave disconnect and cleanup accessible. Keep all imported sources usable.
- [ ] Update the [README](../README.md), privacy guidance and platform quickstarts. Explain the account feed, quota, optional arXiv lookups, folder cutoff, local import, existing cloud settings, disconnect behavior and how to open the original paper on alphaXiv.

**First implementation change.** Start AX-02 with failing tests for two issues reproduced in the [analysis](alphaxiv-integration-analysis.md). An explicit arXiv v1 abstract must resolve to the v1 PDF. Importing the same v7 bytes through alphaXiv and arXiv in either order must leave one source and one indexed copy per project. This work is independently useful while AX-01 establishes the signed-in contract.

## Release implementation

Target the current Windows and Linux desktop lines from beta.17. Keep discovery optional and user-initiated. Ship the three read-only tools, transient account-scoped previews, explicit public metadata lookups and reviewed imports. No data migration or changes to assistant access. Use a temporary loopback OAuth callback and encrypted native storage. Clear transient data on account changes. Validate with mocked authentication and MCP/Atom tests, reader browser workflows, packaging and coordinated native CI before a beta.18 prerelease. Verify published artifacts and the Windows in-place upgrade independently. Use isolated libraries for validation.
