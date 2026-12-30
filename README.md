<div align="center">
  <img src="frontend/public/favicon.svg" width="96" height="96" alt="pdfpal: an open book and AI conversation bubble">
  <h1>pdfpal</h1>
  <p><strong>AI to read deeper, not to avoid reading.</strong></p>
  <p>Use the AI subscription you already pay for to help you read PDFs and Kindle books.</p>
  <p>
    <a href="https://github.com/andrepaim/pdfpal/actions/workflows/ci.yml"><img src="https://github.com/andrepaim/pdfpal/actions/workflows/ci.yml/badge.svg?branch=master" alt="CI"></a>
    <img src="https://img.shields.io/badge/Windows%20%C2%B7%20Linux%20%C2%B7%20WSL-1A1A1A" alt="Windows, Linux and WSL">
    <img src="https://img.shields.io/badge/status-preview-5C55E7" alt="Preview">
  </p>
  <p><a href="https://github.com/andrepaim/pdfpal/releases"><strong>Download</strong></a> · <a href="#how-it-works">Quickstart</a> · <a href="docs/README.md">Documentation</a></p>
</div>

pdfpal puts chat and visual explanations beside the page through **Continue with ChatGPT** in the Windows app, or Claude Code, Codex, or OpenCode, with no additional pdfpal subscription.

There's a lot of vibe researching going on: skim an AI summary, watch an explainer, walk away feeling like you read the paper. Understanding lives in the details those shortcuts flatten: the assumptions, the derivation, the limitations. But going back to reading alone, getting stuck on page 4, and grinding through missing background isn't the answer either. That suffering was never the point. With pdfpal, you read the actual text while AI sits beside the page, unpacking the passage you're stuck on and keeping you moving.

Your library, notes, highlights, and chat history are stored locally. Optional cloud sync can share library metadata and, with separate consent, saved PDF and project conversations between devices. Relevant context goes to your configured AI provider when you ask for help; its terms, charges, and usage limits still apply.

Available as a **Windows desktop app**, a **Linux desktop engineering preview**, or a **CLI and browser reader on Linux/WSL**, with an optional Chrome companion for Kindle for Web.

[![The Ideas tab shows where discrete codes came from and how later papers used them. Open the full pdfpal demo.](screenshots/ideas-preview.webp)](screenshots/pdfpal-demo.mp4?raw=true)

**[Watch the full demo (1 min 42 sec, MP4)](screenshots/pdfpal-demo.mp4?raw=true)** · [How it was recorded](screenshots/CAPTURE.md)

Read [*Attention Is All You Need*](https://arxiv.org/pdf/1706.03762v7) with Codex, then follow an idea through [*Neural Discrete Representation Learning*](https://arxiv.org/abs/1711.00937). The **Ideas** walkthrough starts at **1:21** and uses a saved map. Assistant waits are shortened.

## What pdfpal puts beside the page

- **Optional [alphaXiv preview](docs/reader-guide.md#alphaxiv-preview).** Get account suggestions, import public bookmarks or search for related research by topic. Each submitted topic search uses alphaXiv assistant quota.
- **Find papers.** Search OpenAlex by title, paste a paper URL (arXiv, OpenReview, ACL Anthology, PMLR, a DOI link, or a direct `.pdf`), or upload a local PDF. **Related** lists references and citations from Semantic Scholar, with an OpenAlex fallback. [Sources and discovery →](docs/reader-guide.md#sources-and-discovery)
- **Follow an idea.** The **Ideas** tab maps where each main idea of a paper came from and which later papers took it further, with the sentence behind every link. [How it works →](docs/reader-guide.md#where-a-papers-ideas-come-from)
- **Ask about a passage.** Select the passage you're stuck on and choose **Explain** for a plain-language explanation, or **Ask…** to write your own question. Each paper keeps its own conversation, with math rendered. [Reader guide →](docs/reader-guide.md#selections-questions-and-highlights)
- **Ask across papers.** **Project Chat** asks across every source in a project; toggle sources or scope it to one collection. [Project chat →](docs/reader-guide.md#selections-questions-and-highlights)
- **Explain visually.** Choose **Explain visually** on a selection, or type `/visual <concept>`. Your assistant supplies the content; pdfpal lays out the figures and reveals them in steps. Save the result to a note or export an HTML file that works offline. [Visual explanations →](docs/visual-explanations.md) · [Exported example](screenshots/9-visual-explanation.html)
- **Look up a word offline.** Double-click an English word, or select a two-word term. Definitions come from the bundled English Wiktionary pack and work offline from first launch, with no AI account. [Offline dictionary →](docs/reader-guide.md#offline-dictionary)
- **Keep what you understood.** Save highlights, write Markdown notes, and file sources into nested collections inside a project. [Projects, collections and notes →](docs/reader-guide.md#projects-collections-and-notes)
- **Share what you read.** Turn a highlight, a region, several highlights or the whole paper into a post for **LinkedIn**, **X · Bluesky · Threads** or **Instagram**, built around your own take. The image is drawn on your computer from the paper's own page. [Sharing posts →](docs/share-posts.md)
- **Read Kindle books.** The Chrome companion brings the same chat pane to Kindle for Web: ask about the open book, attach a passage, use `/visual`, and save passages or answers as project notes. [Kindle companion →](extension/README.md)
- **Back up and recover.** Save complete local copies of the library on a schedule, verify them, open a recovery copy beside your current library, and undo deletions from **Recently deleted**. [Backup and recovery →](docs/backup-recovery.md)

## How it works

1. **Install pdfpal.** Use the Windows installer, the Linux Debian package, or a source checkout on Linux/WSL. See [Install](#install).
2. **Connect your AI.** In **AI settings**, choose **Continue with ChatGPT** in the desktop app to use eligible plan allowance directly, or choose an installed coding agent: Claude Code, Codex or OpenCode.
3. **Open a PDF and ask.** Click **New Project**, then **Add Source** to find or upload a paper. Open it, select the passage you're stuck on, and ask.

For Kindle books, download the Chrome companion from **pdfpal menu → Kindle extension** (or **Extension** in the browser reader), load it in Chrome and click **Connect to pdfpal**. [Kindle companion →](extension/README.md#install)

[Reader guide →](docs/reader-guide.md) · [Windows quickstart →](docs/windows-quickstart.md) · [Linux quickstart →](docs/linux-quickstart.md)

## Research with an agent, then read

Finding papers is legwork, and by now agents are better at it than we are: they sweep the literature, follow citation trails, and triage abstracts faster than anyone with twelve tabs open. Reading is the part that's still yours. So pdfpal splits the job: give an agent a topic and it searches on its own, drives the pdfpal CLI through the [agent skill](docs/cli.md#agent-skill), and hands you back a project with the papers already fetched, filed into collections, and ready to read.

1. **Ask an agent** (Claude Code, Codex, or anything that can load the skill):

   > Research recent approaches to efficient attention mechanisms, create a pdfpal project called "Efficient Attention", and add the best papers you find.

2. **The agent finds the papers with its own tools**, then drives the real CLI to build the project. [Example commands →](docs/cli.md#research-with-an-agent)
3. **Open it in the browser**, already organized into collections, then read and ask questions inline, right where the agent left off.

[CLI and agent skill →](docs/cli.md)

## Limits to know first

- **Unsigned Windows preview.** The Windows installer is an unsigned engineering preview, so Windows may show an unknown-publisher prompt. **Check for updates** only looks for signed stable releases; to upgrade between previews, download the target installer from GitHub Releases. [Upgrade →](docs/windows-quickstart.md#upgrade-or-uninstall)
- **Your provider's terms.** Each answer, explanation and post draft is a request to your configured AI provider and uses its allowance; its terms, charges and usage limits still apply. API credentials can charge separately, which pdfpal labels before use.
- **AI can be wrong.** Answers and explanations can contain mistakes. Compare them with the passage and ask a focused follow-up when something is unclear.
- **Uploads up to 25 MB.** **Upload PDF** imports a local file up to 25 MB.
- **Kindle for Web only, English first.** The companion works with Kindle for Web in desktop Chrome, not the native Kindle PC application. English prose is the initial OCR target. The full book is not imported.
- **No npm registry release.** The CLI is installed from this repository; a release is not yet available from the npm registry.
- **Separate Windows and WSL libraries.** Sharing a live SQLite library between them is not a supported preview workflow.
- **Linux validation scope.** Mint 22/Ubuntu 24.04 with X11 is the initial validation environment. Wayland, live account flows and clean-machine installation remain manual acceptance checks. Account persistence requires a supported, unlocked OS keyring.

## Install

| Choose your setup | What you need | Get started |
| --- | --- | --- |
| **Windows desktop preview** | Windows 11 on an Intel/AMD 64-bit computer. No separate Node.js or Git installation for pdfpal. | [Install the Windows app](#windows-desktop-preview) |
| **Linux desktop engineering preview** | x86-64 Debian/Mint/Ubuntu desktop. Node.js 22+ to build; installed app includes its runtime. | [Linux build, installation and acceptance](docs/linux-quickstart.md) |
| **Linux / WSL: CLI and browser reader** | Git and Node.js 22 or newer. | [Install from source](#linux-and-wsl) |

### Windows desktop preview

1. [Open the official GitHub Releases page](https://github.com/andrepaim/pdfpal/releases) and download the **pdfpal-Setup-…-x64.exe** installer from the newest desktop release, marked **Pre-release**.
2. Run the installer, then open **pdfpal** from the Windows Start menu. If upgrading, quit the running app from its tray menu first.
3. In AI settings, choose **Continue with ChatGPT** to use eligible plan allowance directly, or choose an installed coding agent.
4. Create a project, import a PDF, and start reading. See the [PDF quickstart](docs/reader-guide.md#read-a-pdf).

The app menu, tray, ChatGPT skill and upgrades are covered in the [Windows quickstart](docs/windows-quickstart.md) and the [Windows CLI guide](docs/windows-cli.md).

### Linux desktop engineering preview

1. Download the `.deb`, `pdfpal-linux-release.json` and `SHA256SUMS-linux.txt` from the newest desktop release on the [GitHub Releases page](https://github.com/andrepaim/pdfpal/releases), which publishes Windows and Linux together.
2. Check `sha256sum -c SHA256SUMS-linux.txt` in the download directory.
3. Install with `sudo apt install ./pdfpal-<version>-amd64.deb`, then open **pdfpal** from the application menu.

Newer CI artifacts, building from source, the keyring, the bundled CLI and removal are in the [Linux quickstart](docs/linux-quickstart.md).

### Linux and WSL

Install **Git** and **Node.js 22 or newer**. For AI features, also install and authenticate a supported assistant CLI: `claude`, `codex`, or `opencode`. Then run these commands in your Linux or WSL terminal:

```bash
git clone https://github.com/andrepaim/pdfpal.git
cd pdfpal
npm ci
npm start
```

`npm start` starts the local server at `http://localhost:8200` and opens the reader in your browser. To run CLI commands or use the shorter `pdfpal` command, see the [CLI guide](docs/cli.md#run-from-a-source-checkout).

## Your data

Your library, notes, highlights, and chat history are stored locally in `~/.pdfpal` (Windows app: `%USERPROFILE%\.pdfpal`). Using the app needs no account. [Library folder and configuration →](docs/configuration.md)

| Connection | Used for |
| --- | --- |
| Your AI provider | Answers, explanations, idea maps and post drafts. Making an idea map sends the paper’s text, references and selected citation context to the provider. |
| alphaXiv and arXiv | Optional account feed, saved papers and submitted research questions. Public metadata lookups and selected PDF downloads go to arXiv. |
| OpenAlex and Semantic Scholar | Paper search, related papers, later papers in idea maps and clean titles for arXiv/DOI links |
| Paper URLs you add | Downloading the PDF |
| Google account, optional | Cloud library sync: projects, source metadata, nested collections, notes, highlights and reading progress; saved conversations only with separate consent |
| Firebase error reports, optional | Allowlisted codes, versions, platform and timings; off by default |
| GitHub Releases | Update checks you request, and the optional contextual definition model after you confirm its download |

Sign-in alone uploads no library content, and AI-provider sign-in is separate from Google sign-in. PDF files, Kindle extension history and interactive visual assets stay local in the bundled configuration; PDF transfers need a separately configured, billing-enabled Cloud Storage bucket. Keep full local backups. They include managed PDFs, notes, highlights, saved conversations and visual explanations, and are not encrypted by pdfpal. Shared error reports exclude documents, conversations, titles, filenames and raw error messages. Optional usage analytics is a separate setting. [Cloud sync →](docs/firebase-setup.md) · [Backups →](docs/backup-recovery.md) · [Error reporting →](docs/error-reports.md)

## Preview status

Current desktop releases are engineering prereleases, marked **Pre-release**; stable releases require publisher signing. CI builds the Linux package and validates its sandbox, keyring and CLI with isolated data. A desktop release is published only after Linux regression and Windows installer acceptance pass. Live account flows and interactive desktop acceptance remain separate gates. Cloud sync is a desktop sync alpha, not a complete backup of all pdfpal content. Kindle capture has been reported working on the owner's Kindle setup; broader checks across books, themes and layouts are still open. [Plans and dated evidence →](docs/README.md#plans-and-historical-evidence)

## Build from source

```bash
git clone https://github.com/andrepaim/pdfpal.git
cd pdfpal
npm ci
npm run typecheck
npm test
```

Use Node.js 22 or newer. `npm ci` runs the build automatically through its prepare hook. After changing source code, rebuild with `npm run build`. See the [development guide](docs/development.md) for browser tests, package checks and what CI runs, and the [desktop build guide](desktop/README.md) for Windows and Linux packages.

## Project references

- [Documentation index](docs/README.md)
- [Command line and agent skill](docs/cli.md)
- [Library folder and configuration](docs/configuration.md)
- [Architecture](docs/architecture.md)
- [Development and tests](docs/development.md)
- [Desktop build guide](desktop/README.md)
- [Coordinated desktop release pipeline](docs/windows-release-pipeline.md)
- [README media capture](screenshots/CAPTURE.md)

## License and source

pdfpal is distributed under the [MIT License](LICENSE). The bundled English Wiktionary dictionary pack comes from [Contextual Dictionary](https://github.com/andrepaim/contextual-dictionary) and is distributed under CC BY-SA 4.0, with attribution to the Wiktionary contributors; see its [notices](data/dictionary/NOTICES-dictionary.txt). The Inter and Newsreader fonts used to draw share cards are under the SIL Open Font License 1.1 ([Inter](frontend/public/fonts/Inter-OFL.txt), [Newsreader](frontend/public/fonts/Newsreader-OFL.txt)). The Kindle companion's OCR components are Tesseract.js and Tesseract.js-core (Apache-2.0) and `@tesseract.js-data/eng` (package license MIT); their license files are included under `ocr/` in the extension build. The optional contextual definition model is Ettin-150m-WSD (Apache-2.0) on the Ettin base encoder (MIT), run with ONNX Runtime (MIT); see the [model notice](scripts/sense-notices/MODEL.txt). Desktop packages include `THIRD_PARTY_NOTICES.txt` with the licenses of their runtime dependencies.
