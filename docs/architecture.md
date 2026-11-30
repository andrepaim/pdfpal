# Architecture

The Windows desktop app, Linux desktop engineering preview, web reader, Kindle companion, and CLI share TypeScript services, local storage, and AI configuration. The desktop app hosts the reader and its local backend in Electron. Windows closes to its tray; Linux closes by quitting safely. The web reader uses the same-origin Fastify API; the extension uses a loopback bridge with revocable credentials. The standalone CLI calls services directly; the bundled Windows CLI connects to the running app through a private pipe, and `pdfpal-desktop-cli` on Linux uses authenticated loopback HTTP. Kindle conversations are scoped to connection, project, and book, separately from PDF chat sessions. Saved notes are available in the project UI.

```text
Web reader ── HTTP ──▶ Fastify API ──┐
Kindle companion ────▶ Local bridge ─┤
                                    ├── TypeScript services
pdfpal CLI ─────────────────────────┘       │
                                            ├── SQLite, retrieval, notes, history
                                            ├── Managed PDF copies and extracted text
                                            ├── ChatGPT (desktop) / Claude / Codex / OpenCode
                                            └── OpenAlex / Semantic Scholar
```

## Main data paths

- **Ingest**: `SourceService` resolves a local file or URL, extracts its text, stores a managed PDF copy, and chunks/indexes the text in SQLite FTS5.
- **Ask**: `ChatService` scopes retrieval by project, source, or collection, builds a grounded prompt from matching passages, invokes the configured AI provider, and persists the answer and source references.
- **Use**: React pages call the Fastify API; CLI commands and [`skills/pdfpal-cli`](../skills/pdfpal-cli/) automate the same core operations. Reading subprocesses run with tools disabled. Paper discovery uses the separate OpenAlex and Semantic Scholar services; an external research agent can use its own tools before importing papers.

The implementation follows that split:

- [`desktop/`](../desktop/) contains the optional desktop shell, Windows/Linux packaging tooling, and platform acceptance checks. See the [desktop build guide](../desktop/README.md) and [automatic release pipeline](windows-release-pipeline.md).
- [`extension/`](../extension/) contains the Chrome side panel, reader capture, bundled OCR, and guided connection flow.
- [`frontend/src`](../frontend/src/) contains the reader, chat, projects, notes, collections, and source-discovery UI.
- [`src/server`](../src/server/) exposes the HTTP API and serves the built frontend.
- [`src/cli`](../src/cli/) defines the scriptable `pdfpal` commands.
- [`src/core`](../src/core/) owns projects, sources, collections, notes, retrieval, chat, PDF handling, configuration, and agent invocation.

The source package build contains the compiled TypeScript server/CLI, built React frontend, unpacked Chrome extension, and matching ZIP with bundled OCR assets. The [library folder](configuration.md#library-folder) holds the working data. Network access supports source downloads, paper discovery, the configured AI provider and, when enabled, Firebase cloud sync and telemetry. The Windows shell also handles account sign-in and explicit update checks. The local server is intended for single-user operation.

For the services, storage, commands and constraints in more detail, see the [developer guide](../CLAUDE.md).
