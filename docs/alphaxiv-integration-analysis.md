# alphaXiv and PDFPal — from discovery to a close reading

30 December 2026 · Product and engineering assessment · PDFPal `feat/mac-desktop` at `bbe5fd3`

**Recommendation.** Build a two-way path between a public paper on alphaXiv and a specific version in a PDFPal project. Start with links and reliable imports. Then test a small, read-only **Discover** view using alphaXiv's documented MCP service. The best reason to connect an account is to bring a reader's existing interests and saved papers into a project. The most useful feature inside the reader is **Similar papers**, which has a different integration path.

[Product comparison](#what-each-product-does-well) · [Live tests](#what-i-tested) · [API choice](#which-interface-to-use) · [Experience](#proposed-experience) · [Engineering](#implementation-in-this-repository) · [Decision gates](#how-to-decide-whether-to-ship)

## What each product does well

Open [alphaXiv Explore](https://www.alphaxiv.org/) and the first decision is which paper deserves attention. Open [PDFPal](../README.md) and the first decision is which project to work on. That difference matters more than their overlapping PDF and chat controls.

| Reader's job | alphaXiv | PDFPal today | Implication |
|---|---|---|---|
| Find work without knowing a title | Subject, time and topic filters, ranked paper cards, short explanations, visual previews, engagement and researcher suggestions. Signed-in feeds add personalization. | Search a catalog, paste a URL, upload a file, add a Kindle book, or follow the citation trail. No personal paper feed in the reviewed build. | Offer a short list for a particular project. Keep browsing optional. |
| Judge relevance quickly | The [abstract page](https://www.alphaxiv.org/abs/1706.03762) brings together author affiliations, venue, context, code, AI overview with page links, audio, an explainer, related work and discussion on this example. Availability varies by paper. | [Paper search](../screenshots/3-search.png) emphasizes title, authors, venue, citations and PDF availability. | Add an abstract preview, the reason the item surfaced, version and whether the project already contains it. |
| Work through a hard passage | [Paper view](https://www.alphaxiv.org/pdf/1706.03762) keeps a PDF beside information, BibTeX, versions, related papers and assistant controls. It also supports private annotation. | [Selection and page-aware chat](../screenshots/reader-decoder-masking.png), [interactive visual explanations](../screenshots/visual-softmax-scaling.png), local search, and project questions across selected sources using the user's chosen AI provider. | Preserve this flow. Let a question lead to another paper without replacing the open page. |
| Follow connections | Similarity, linked authors, [researcher directory](https://www.alphaxiv.org/researchers), [researcher map](https://www.alphaxiv.org/researchers/map), organization links and follows. | [References and Citing](../screenshots/2-related.png) give directional citation relationships. | Show three distinct relationships. Similarity alone cannot substantiate a citation. |
| Ask a human | Readers can associate questions with a region, reply, vote and discuss a critique under [community guidelines](https://www.alphaxiv.org/commentguidelines). | Highlights, notes, and saved conversations are personal project material. The local [share cards plan](share-cards-plan.md) describes a future export option. | Open the paper discussion externally. A reviewed question draft could later reuse page and version information. Never infer permission to publish from a highlight. |
| Organize and revisit | Overlapping reading-status folders, nested folders, including shared ones, private uploads, notes and highlights. | [Nested project collections](../screenshots/6-collections.png), source-linked Markdown notes, reading position, project-wide highlights and local files. One collection per source. | Treat a bookmark as a candidate. Let the reader decide when to acquire and file a PDF. |
| Carry research across contexts | The [privacy policy](https://www.alphaxiv.org/privacy) describes account history, browser extension, private PDF handling, recommendations and assistant processing. | Local SQLite and files, CLI, optional sync, separate chat sync and PDF transfer controls, plus the Kindle companion. AI requests can leave the device. | Independent alphaXiv consent, account separation, and no requirement to connect for the existing reader. |

### What makes it feel like a social network

There are three different reasons to revisit alphaXiv. **People** give continuity across publications. **Papers** give each conversation an enduring object, sometimes down to one confusing equation. **Feeds and folders** turn ongoing interest into the next reading decision. The paper stays useful to a reader who never posts. On *Attention Is All You Need*, for example, the public thread about variable-length sequences gives a newcomer a question to pursue in the text.

The strongest competitive overlap is the reader itself. Selection-based AI, highlighting and a sidebar already exist in both. A durable PDFPal advantage is that a user can take one interesting claim from that discussion, work through it against a pinned PDF, compare it to another source in a private project, and keep that record even if a provider disappears. A public comment system of PDFPal's own would also require identities, moderation, notification controls and a community large enough to answer. Linking out captures much of the value at low cost.

## What I tested

I opened Explore, the abstract, the PDF reader and the [API keys page](https://www.alphaxiv.org/settings/api-keys) in a clean browser. Settings redirected to sign-in. I checked the public [MCP documentation](https://www.alphaxiv.org/docs/mcp), the [HTTP reference](https://api-dev.alphaxiv.org/) and its [OpenAPI document](https://api-dev.alphaxiv.org/api.json), then sent small read-only requests. The PDFPal tests used the repository's temporary test configuration and no real library. No credentials, AI calls, account changes or remote writes were used.

| Test | Observed result | Consequence |
|---|---|---|
| Unauthenticated MCP `initialize` | HTTP 401 and a bearer challenge identifying the protected resource and OAuth issuer. | The key page is one route in. A desktop user can also use OAuth. I did not test sign-in, actual tool calls, plan eligibility, key creation, expiry or account-specific limits. |
| [Paper preview](https://api.alphaxiv.org/papers/v3/1706.03762/preview) | HTTP 200 without credentials. Universal ID `1706.03762`, versioned ID `1706.03762v7`, first publication in 2017, version date in 2023, plus authors, metrics and availability flags. | A single date labeled “Submitted” can make foundational work look new. Keep original and version dates separate. |
| [Similar papers](https://api.alphaxiv.org/papers/v3/1706.03762/similar-papers?limit=3) | HTTP 200. In order, Bahdanau et al. on alignment, Shaw et al. on relative position, Gehring et al. on convolutional sequence models. The first two matched the visible reader suggestions. | This is a concrete way to add an adjacent reading path without an AI call by PDFPal. One example does not establish recommendation quality. |
| [Hot over 30 days](https://api.alphaxiv.org/papers/v3/feed?pageNum=0&pageSize=3&sort=Hot&interval=30%20Days) | HTTP 200 with rich records. One numeric arXiv ID, one alphaXiv publication and one blog entry. The sample changes over time. | Converting every universal ID to an arXiv URL would have failed on two of three items here. This tiny sample is not a coverage estimate. |
| [arXiv metadata batch](https://export.arxiv.org/api/query?id_list=2205.14135,2307.08691,1911.02150,1706.03762,2004.05150,2305.13245&max_results=6) | Six IDs returned six versioned records in a different order from the request. | Join by ID and restore feed order. Never zip results by array position. |
| PDFPal's URL resolver and extraction | The alphaXiv abstract linked through `citation_pdf_url` to a hosted v7 PDF. [arXiv v7](https://arxiv.org/pdf/1706.03762v7) returned the same SHA-256, 2,215,244 bytes, 15 pages and 39,760 extracted characters. | Pasting this alphaXiv abstract URL already works without an account. It relies on page metadata, so prefer an explicit arXiv mapping where possible. |
| Two URL imports into one temporary project | The normal Fastify source route produced **two sources with one distinct hash**, each with 38 indexed chunks. Calling the service again with its deduplication option reused a source. | Fix cross-provider identity before adding a feed. Otherwise a discovery success can duplicate search results and split reading history. |
| URL rewriting | `rewritePdfUrl("https://arxiv.org/abs/1706.03762v1")` produced `https://arxiv.org/pdf/1706.03762`. A direct versioned PDF URL retained its suffix. | Preserve explicit versions. Avoid pointing a note written against v1 at today's latest revision. |

The public tests establish technical behavior on this date. They do not establish product support, a pricing commitment or permission to republish data.

## Which interface to use

### MCP for account access and research tasks

The [MCP server](https://www.alphaxiv.org/docs/mcp) documents 45 tools. A client can call a named tool directly when the user presses a button. PDFPal does not need a model to plan those calls. Some remote operations themselves use alphaXiv's assistant allowance.

| User action | Relevant MCP tools | Product limits |
|---|---|---|
| Browse recommendations | `get_for_you_feed`, `get_hot_feed` | Ordered universal IDs only. Default 20, requested limit 1–200, first page only. Includes blogs. Hot uses 30 days and can add a conference entry. For You can be seeded and refreshes asynchronously. Reads do not count as impressions or consume assistant quota. |
| Locate a known work | `lookup_paper` | Up to ten matches by name or method. Confirm ambiguous matches. An exact ID is preferable. |
| Explore a question | `discover_papers` | Keyword and semantic retrieval with optional further rounds. Typically 5–15 candidates. Can prioritize recent, historical or popular work. Send a reviewed English question, stated keywords and effort level on submission. Avoid running this on each keystroke. |
| Preview evidence | `answer_pdf_queries`, `get_paper_content` | The former returns relevant pages as XML, including possible withdrawal or version notices. The latter defaults to an AI report when available. Even explicit full text is separate from PDFPal's local evidence. Neither is a PDF download. |
| Check implementations | `get_paper_code`, `read_files_from_github_repository` | A link may be third-party. Show provenance and open links externally. The file tool has a documented 150 reads/hour/account limit. No need to run code. |
| Follow people | `find_researchers`, `get_researcher`, `resolve_researchers`, `list_followed_researchers`, `get_researcher_papers` | Use confirmed profile slugs. Recent work can be fetched for up to 25 researchers per call. `follow_researcher` and `unfollow_researcher` change the account and deserve separate user actions. |
| Browse saved work | `list_library` | Can include the 50 most recently **published** papers per folder and a truncation flag. Membership checks accept up to 50 known items. An older paper saved today may be missing. Never infer deletion from absence. |
| Save back | `save_papers_to_folder` | Additive and idempotent for up to 50 items. Check per-item results and sharing status. Exclude moves, deletion and private uploads from the initial integration. |
| Bring in personal notes | `list_annotated_papers`, `get_paper_notes` | 25 works per page, then a separate text read per work with a 40,000-character budget. Notes can relate to an abstract, overview or blog. Newer highlights may be omitted. No corresponding private note writer documented in MCP. |
| Discuss a paper with humans | Open its alphaXiv abstract page | The MCP community tools concern public AI Track agent identities and posts. I found no documented MCP equivalent for ordinary paper-thread replies, voting, or an exact Similar list. |

**Quota matters even for reads.** The docs distinguish consuming allowance from requiring remaining allowance. Feeds, library and follow operations remain available independently. Other research and researcher-search operations can stop when allowance is exhausted. Avoid quoting a fixed free tier or making discovery depend on an assistant call per card. Treat plan limits as an authenticated-test question.

### HTTP for richer paper data, subject to confirmation

The [OpenAPI reference](https://api-dev.alphaxiv.org/api.json) describes the service used by alphaXiv's own clients. Its schema includes previews, semantic neighbors, resolved references, metrics, feed filters, custom feeds and paged library access. The older v2 metadata routes are marked deprecated. The three production GETs above worked without credentials, while the MCP endpoint required authentication.

This difference changes the product decision. **If alphaXiv supports third-party use of its v3 reads, Similar is the best first native feature.** It can return useful cards in one request tied to the paper already on screen. The feed endpoint can also avoid a second metadata service for Hot. A supported paginated folder API could solve the 50-item limitation. I did not verify authenticated HTTP access or whether the MCP key grants it.

Until confirmed, keep direct HTTP behind an independent adapter and disabled in distributed builds. Avoid dependency on browser sessions, internal endpoints, scraping or changing HTML. Ask alphaXiv which reads are supported for third-party desktop clients, whether there is a batch preview method, which credentials apply, what can be cached or displayed, and how changes and limits are communicated. The [terms](https://www.alphaxiv.org/terms) restrict scraping and commercial use without authorization. Obtain clarity before distributing a commercial integration or mirroring content.

### Keys, OAuth and account boundaries

- **Interactive desktop.** Prefer OAuth 2.1 via the system browser. The live [resource metadata](https://api.alphaxiv.org/.well-known/oauth-protected-resource/mcp/v1) points to the [authorization server](https://api.alphaxiv.org/.well-known/oauth-authorization-server/auth), which advertises registration, authorization code, S256, refresh and revocation. Validate desktop callback acceptance in a pilot. Follow the [MCP authorization spec](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization) and [native-app guidance](https://www.rfc-editor.org/rfc/rfc8252) for PKCE, state, redirect validation and resource binding.
- **Personal scripts or a development pilot.** The [key settings](https://www.alphaxiv.org/settings/api-keys) are documented under MCP/API. A personal key goes in an Authorization bearer header over HTTPS. Deleting it revokes access according to the docs. Avoid shared application keys, command-line secrets and pasted keys in chat. Disconnect removes the local secret. Distinguish that from revoking a manually created key at alphaXiv.
- **Transport.** Use an MCP client from the local backend to `https://api.alphaxiv.org/mcp/v1`. The documented protocol is 2025-11-25, stateless Streamable HTTP with SSE replies. Browser-origin calls are unsupported. Initialize, negotiate, list capabilities, and check the expected tool schemas. Do not expose arbitrary tool execution to the renderer.
- **Scope.** The protected resource advertises email and profile scopes. Those do not establish a server-enforced read-only permission. Enforce the allowed operations in PDFPal and explain that distinction. Keep secrets outside SQLite, exported backups, sync, logs, renderer storage, prompts and child-process environments. Use a separate protected account store modeled on the [desktop vault](../desktop/src/chatgpt/vault.mjs). For standalone use, start with session-only credentials if an OS credential store is unavailable.

## Proposed experience

### A reader working through attention mechanisms

1. In the *Transformers* project, the reader opens **Add source → Discover**. **Saved** shows papers already selected on alphaXiv. **For You** and **Hot** are separate choices. Leave the existing catalog available without connecting.
2. On a result, show title, authors, first publication, version, a short abstract preview, and where it came from. Offer **Add to project**, **Open existing**, or **Open on alphaXiv** as appropriate. A website, blog or unresolved ID should never silently become a failed PDF import.
3. Inside *Attention Is All You Need*, the reader opens **Related → Similar** and selects *Self-Attention with Relative Position Representations*. Where the HTTP feature is unavailable, offer **Explore a question** using MCP, with an editable question. Describe those results as a topical search.
4. The reader adds the selected work, then asks PDFPal's existing project chat, “How do these two papers encode word order? Show the equations and assumptions in each.” The answer should refer to local pages in the selected versions. The public feed, AI overview and comments stay out of the evidence unless deliberately supplied and labeled.
5. A remaining question can go to **Open discussion on alphaXiv**. A future **Copy question** action could include only a reviewed question, paper ID and page. Keep private notes and other project sources out of the draft by default.

### How suggestions should work

Keep the original provider order as the default. For You reflects one account across subjects. A project on statistical physics and a project on Transformers would otherwise receive the same list. An optional **Relevant to this project** view can rerank the retrieved candidates locally.

- Use titles and available abstracts of confirmed project papers, explicit topic terms and known citation edges. Compute lexical overlap on device. Start with a clear baseline, preserve provider rank for ties, and collapse duplicate versions. No project contents need to go to alphaXiv for this step.
- Explain matches with checkable statements such as “Cited by a paper in this project” or “Matches your topic ‘relative position’.” Only display a relationship when the underlying data supports it. The feed itself supplies no recommendation explanation.
- Keep **Dismiss in PDFPal** local. Do not silently vote, save, follow or record impressions on alphaXiv. Local reranking can reorder a candidate pool but cannot surface missing work. For cold starts offer a topic query or the existing catalog.
- On a narrow research topic, a **From researchers I follow** list sorted by recent publication may beat Hot. Evaluate it separately. Views and votes can be useful context but do not establish scientific quality.

### A pilot without changing the app

An external host with both alphaXiv MCP and PDFPal's [CLI skill](../skills/pdfpal-cli/SKILL.md) can already coordinate discovery and import. That host must have local access to the intended library. A cloud-only assistant cannot reach the desktop through the skill alone. This is a proposed workflow, not an authenticated test.

> Find papers on relative position representations in self-attention through alphaXiv. Show five candidates and identify which are already in my Transformers project. Do not send the project contents to alphaXiv. Wait for my selection before importing. Then add the selected versions to the project and verify the indexed pages.

Run the external search using only the topic. Compare locally with existing sources. Use the [desktop CLI safeguards](windows-cli.md) for library identity, operation receipts, duplicate handling and extraction checks. This lets a small group try the idea without adding a second agent runtime to PDFPal.

## Implementation in this repository

### Reuse these seams

| Area | Current behavior | Proposed change |
|---|---|---|
| [Add source](../frontend/src/components/SearchPaperModal.tsx) and [Fastify routes](../src/server/app.ts) | The loading label mentions Semantic Scholar and arXiv. The paper-search route actually queries OpenAlex. The modal tracks additions from the current session. | Correct the attribution. Add an explicit Discover option with independent account state and loading errors. Match against all project sources. |
| [Related panel](../frontend/src/components/RelatedPanel.tsx) and [research service](../src/core/research.ts) | Semantic Scholar with an OpenAlex fallback on unresolved work. Caches references and citations. The ID parser recognizes modern arXiv URLs and DOIs, missing the alphaXiv asset URL observed in the test. | Add Similar only when supported. Leave references and citing papers untouched. Keep provider rank and discovery provenance separate from the citation cache. |
| [PDF resolver](../src/core/pdf.ts), [source service](../src/core/sources.ts), [desktop CLI route](../src/server/cli.ts) | URL rewriting, extraction, storage and indexing already exist. Hash reuse is conditional on the operation options. | Share the import policy and preserve pinned revisions. A repeat should open the source, keeping progress, notes and existing collection intact. |
| [Source model](../src/core/types.ts), [sync schema](../src/shared/sync/schema.ts) and [Firestore rules](../cloud/firestore.rules) | A source has a project, one collection, a URL and a content hash. Notes and highlights can sync. | Keep provider identities, account caches and remote folder membership local and separate. Review any future sync changes explicitly. |
| [Chat](../src/core/chat.ts), [retrieval](../src/core/retrieval.ts) and [agent launcher](../src/core/agents.ts) | Local retrieval grounds reading requests. Claude runs with MCP tools disabled and Codex ignores user configuration. | Use a dedicated backend client. Preserve reader isolation even if the user installed alphaXiv MCP in a different application. |

### Proposed data path

```text
Add source / Related
    → typed actions on PDFPal's local Fastify server
    → discovery service with a small list of permitted operations
       ├─ alphaXiv MCP for feeds, library and explicit questions
       ├─ arXiv for public metadata by ID
       └─ optional confirmed alphaXiv HTTP reads for richer cards and Similar
    → candidate list and local project matching
    → reader chooses a paper and version
    → existing source import → managed PDF → indexed pages → reader
```

**Feed hydration.** Fetch a single small page on demand. Separate arXiv IDs, including legacy identifiers, from opaque IDs, uploads and links. Check existing local metadata. For unresolved public arXiv entries, group IDs into one [arXiv API request](https://info.arxiv.org/help/api/user-manual.html) with an explicit result limit. This sends the selected IDs to another service, so disclose that data flow and offer a link-only option. Respect the [arXiv API terms](https://info.arxiv.org/help/api/tou.html), including one connection and at most one legacy API request every three seconds. Restore the original ordering. Leave unmatched items as links when a safe public destination is known. Never guess a private PDF URL or send private identifiers to another provider.

**Paper identity.** Treat the work, revision and file as separate concepts. Store a mapping from a source to the provider's work ID, the verified revision if known, and how it was discovered. Keep the current content hash as the file identity. First check exact known revision in the target project, then verify bytes on new imports. A different version warrants a choice to keep both, with annotations attached to the original. Different bytes for the same claimed version need review. Neither a title match nor a generic DOI match establishes identical pagination. Avoid retroactively claiming a version for an old unversioned file.

**Folder semantics.** Use alphaXiv folders as import filters. A paper in both Reading and Want to read should appear once with both remote labels. Let the reader pick one local destination. Do not move an existing source on reimport. A truncated response must say so. A later opt-in save back can add a bookmark to a chosen destination, with a warning for shared folders. Avoid bidirectional moves or deletes.

**Private annotations.** A later import should show a preview and create a separate attributed snapshot. Preserve version, page, color, date, passage and truncation notice. Only turn a PDF passage into a native highlight if page, version and unique text placement can be verified against the local PDF. Otherwise retain text. A normal PDFPal note may sync to Firebase when enabled. Show that consequence before saving a snapshot. Never overwrite a locally edited note on refresh.

**Resilience.** Validate MCP results at the boundary. Some tools describe JSON, others formatted text or XML, and a successful call can contain a no-match message. Validate IDs before constructing URLs, accept only expected source origins for automatic fetches, bound response size and redirects, and never forward an alphaXiv token to a PDF host. On schema drift, disable the affected action. On 401, reconnect. On 429, respect retry guidance. A failed provider must not block local reading. Keep personal results isolated per account and library, purge temporary data on disconnect, and retain deliberately imported work.

## How to decide whether to ship

The [current focus plan](reader-beta-and-retrieval-plan.md) prioritizes beta activation and measured retrieval quality. Keep this proposal outside that release unless it addresses an observed barrier.

| Order | Deliverable | Decision it should settle |
|---|---|---|
| 0 · Now | Test the external host workflow and public URL handoff. | Do people actually bring recommendations into PDFPal and read them? |
| 1 · Foundation | Stable arXiv and alphaXiv identity, explicit version preservation, duplicate-safe imports, **Open on alphaXiv**. | Can the same work travel both ways without duplicate sources or lost annotations? |
| 2 · Small pilot | OAuth and read-only Saved, For You and Hot. Start with Saved if only one can ship. Use a minimal tool list. | Is the account connection worth the friction? What fraction of candidates resolve into usable cards? |
| 3 · Reading workflow | Similar if HTTP access is supported. Add submitted topic discovery and followed-author results if readers use them. | Which channel leads to a useful second paper? |
| 4 · Optional | Explicit bookmark export, then selected note snapshots if requested. | Can users predict exactly what leaves the project or becomes shared? |

**Proposed evaluation.** Compare existing search and citation browsing with Saved, For You, Hot, Similar and a submitted topic query. Include a new user, a mixed-interest account, a specialist and a project outside machine learning. Have participants label relevance in the first five results and record the number of genuinely new works. Measure time to the first useful page and the share of discovery sessions that lead within seven days to a page-linked question, highlight or note. Also ask about quiet reading, which that proxy misses. Use a consented study or local counters without titles, IDs, prompts, author lists or raw feed data.

**Acceptance cases.** Test an empty feed, a stale feed, mixed IDs and blogs, a work already present under another URL, a newer revision, a withdrawn PDF, an ambiguous title, more than 50 folder entries, private uploads, truncated notes, account switching, offline access, quota exhaustion and malformed responses. Recheck that normal reading makes no alphaXiv request and that revoking the connection leaves imported files usable.

**Decision rule.** If readers mostly know which paper they want, prioritize links and duplicate-safe import. If they already curate on alphaXiv, prioritize Saved. If they get stuck deciding what to read after one paper, prioritize Similar. Expand into broader feeds only if the pilot shows more sustained reading than today's workflow.
