# Reading with pdfpal

This guide covers the current PDF reader; [Kindle capture](../extension/README.md#capture-a-passage) has its own workflow. [Install pdfpal](../README.md#install) first.

## Read a PDF

1. Click **New Project** and give it a title.
2. Click **Add Source** and search by title, paste a paper URL (arXiv, OpenReview, ACL Anthology, PMLR, a DOI link, or a direct `.pdf`), or choose **Upload PDF** to import a local file up to 25 MB.
3. Open the source, select the passage you're stuck on to ask about it, or save it as a highlight.
4. Switch to the **Notes** tab and write what you understood in your own words as a markdown note; it renders as you read it back.
5. Ask a question across every source in the project from **Project Chat**.

## Sources and discovery

- **Paper search**: search OpenAlex by title, one click to add.
- **Related papers**: references and citations from Semantic Scholar, with an OpenAlex fallback when needed, one click to add.
- **Smart PDF resolver**: paste any URL: arXiv, OpenReview, ACL Anthology, PMLR, a DOI link, or a direct `.pdf`; tracking params stripped automatically.
- **Project-wide full-text search**: SQLite FTS5 across every already-indexed source.
- **Managed local copies**: PDFs are copied locally; falls back to the source URL if a managed copy is deleted.

## alphaXiv preview

In a project, open **Add Source → Discover → Connect alphaXiv**. Finish authorization in your browser. Reading and catalog search work without connecting. This preview uses three read-only [MCP tools](https://www.alphaxiv.org/docs/mcp). Desktop builds use the system credential store for each library. On Linux, unlock your Secret Service or compatible keyring first. The standalone server keeps the connection in memory until it exits. Browser authorization and renewal still need interactive pilot testing, including WSL loopback routing.

- **For You** requests 20 suggestions in account order. This feed can include starter suggestions and links without a PDF. Select **Refresh** for a new snapshot. Project matches are computed locally.
- **Saved** lists your folders. Select folders and optionally include subfolders, then choose **Show papers**. alphaXiv returns a snapshot for the entire library. PDFPal filters locally, combines matching bookmarks and excludes uploads without explicit public visibility. A truncated folder can omit older publications even if you saved them recently. You can still paste a public URL. This is a one-way copy. PDFPal leaves your alphaXiv library unchanged.
- **Related → Similar** in the PDF reader opens an editable form. Check the question and keywords for personal information before sending. **Find papers** sends those fields, difficulty 3 and an optional priority to alphaXiv. Each submission uses assistant quota, even if cancelled. Topic results may differ from alphaXiv's web recommendations. Your notes, chat, page position and PDF contents stay out of the request.

**Load details** or **Review** can send selected public IDs to arXiv to look up titles, abstracts and revisions. Automatic lookups are off initially. Choose a destination before review. Click **Import** to download the reviewed PDFs from arXiv, up to 25 MiB each. Existing identical files retain their collection, reading position and annotations. Check the revision before choosing **Keep both**. Files without extractable text can still be read.

A batch saves one paper at a time. Stop after the current paper or retry failures. Closing Discover pauses the queue while the project stays open. After a restart, reopen Saved and check project matches before trying again. **Disconnect** clears the local connection and previews and attempts token revocation. Imported papers remain in the project and follow your existing [sync preferences](firebase-setup.md). If revocation fails, check alphaXiv account settings. Review the provider's [terms](https://www.alphaxiv.org/terms) and [privacy policy](https://www.alphaxiv.org/privacy).

## Where a paper's ideas come from

Open a PDF, choose **Ideas** beside **Related**, select an assistant and click **Map the ideas**. Pick an idea to follow its branches from top to bottom.

- **Came from** shows earlier works the paper draws on. Open a row to see how the authors used a work and read the supporting passage. pdfpal checks the title or author and year against the bibliography, falling back to the paper’s text when it cannot find a reference list.
- **Show passage** reveals the authors’ own words about the selected idea. Click a page number to jump to that page in the PDF.
- **Led to** shows how later papers developed or challenged the idea. Open a row to read the sentence in which the later paper cites this one.

Dashed branches with hollow dots mark less certain connections. **Related work** means the authors describe a similarity. **Weak evidence** means the sentence may only mention the idea or may leave the cited paper unclear. Check the passages before relying on the assistant’s interpretation.

Choose **Open in pdfpal** for a paper marked **In your library**. When a link is available, you can also open a paper online or add it to your project. Opening **Related** can supply missing links for earlier works.

### What gets sent and saved

Making a map sends the paper’s extracted text and references to your assistant. pdfpal looks up the title or paper identifier on Semantic Scholar. For widely cited papers it samples citations across years. Your assistant reviews up to 60 candidates with citing sentences and receives short excerpts of available abstracts. The map can miss relevant work, especially when citing sentences are unavailable.

The first half appears while pdfpal looks for later papers. **Cancel** keeps any finished work. If the lookup fails, **Try again** searches for later papers using the ideas already saved. A [Semantic Scholar key](configuration.md) can help with rate limits.

pdfpal keeps one map per paper in the local library and includes it in [library backups](backup-recovery.md). Maps stay off cloud sync. Opening a saved map makes no new assistant or Semantic Scholar request. **Make the map again** requests a replacement.

## Selections, questions and highlights

Select a passage of three or more words to open the action menu. **Explain** opens reader chat and immediately asks your selected assistant to explain the passage in plain language using its page context. **Ask…** attaches the passage so you can write your own question, **Highlight** saves it, and **Explain visually** starts a [visual explanation](visual-explanations.md). A selection spanning a page break is highlighted as separate rectangles on each page. The project **Highlights** view groups saved annotations by source and opens their reading context.

Questions about a selected passage use the selection's page and neighboring pages when available, plus relevant indexed passages. This improves context around formulas and definitions; it does not send the entire project or guarantee a correct answer. Reading calls disable the assistant's shell and web tools. Use **Related** or paper search for discovery, or have an external research agent collect sources first.

Each paper has its own chat, with persistent conversation history restored across sessions; answers render math (KaTeX). Answers use retrieved local text and the assistant’s background knowledge.

In the desktop app, open **AI settings** to choose a default model for Claude Code or Codex. Choose **Automatic** to let the assistant pick, or enter a custom model ID your account can use. ChatGPT lists the models available to your connected account.

To switch models for one paper, open its **AI Chat** tab and use the model menu beside the assistant. PDFPal remembers the choice for that paper and assistant on this device. Your next question, **Explain**, or **Explain visually** uses that model. Choose **Use default** to follow the assistant’s settings again.

For models that support a choice of reasoning level, **AI settings** also offers **Effort**. Leave it on **Automatic** or save a default for that model. In a paper’s **AI Chat**, choose an effort beside the model to override the default for that paper and model. Switching models restores each one’s choice. **Use default** follows your settings again. For ChatGPT, use **Refresh models** in AI settings to update the account’s available choices.

**Project Chat** asks across indexed project sources. Toggle sources or select a collection to narrow its scope. Kindle source entries hold book references, not full book text, so adding one does not make the whole book searchable in project chat. See the [retrieval baseline](retrieval-baseline.md) for measured coverage and limitations.

## Offline dictionary

Double-click an English word, or select one or two words. When the bundled English Wiktionary dictionary has an entry, the reader shows just its definition card. It recognizes base forms such as “mouse” for “mice”, hyphenated words and listed compounds such as “neural network”. A word inside a listed compound can show that compound before the individual word.

**Show all meanings** expands the card and **Show fewer** collapses it. Press **Escape** or click elsewhere to dismiss it. If a lookup fails or finds no entry, choose **Explain** to ask about the selected text. Select three or more words to open the full action menu, including **Ask** and **Highlight**.

Open **Reading preferences** with the sliders icon in the reader toolbar. Turn off **Show definitions on selection** to use the full action menu for selections of any length. The browser remembers this choice. Definitions work locally without an AI account, provider call or network lookup. The card credits Wiktionary and can show an inflection note such as “plural of mouse.”

**Show the best-fitting meaning first** uses a local English model to order the meanings within each entry. It's off by default and the library remembers its setting while definitions are off. If a download is needed, the panel shows its size and waits for you to choose **Download and turn on**. Every library on the computer can reuse the verified files offline. The card uses dictionary order while the model starts or when it cannot choose a meaning. The Kindle companion does not include the PDF definition card. See [contextual definition order](contextual-definitions.md) for setup details.

## Page appearance and navigation

In **Reading preferences**, **Dark pages** under **Appearance** changes the page background and text colors. Switch it off to see original colors in figures and photos. The browser remembers the choice across documents and reloads.

Reading progress restores the last page for each source. After following an internal PDF reference link, **Back to citation** returns to the previous position and zoom. Repeated reference jumps can be retraced in order. This control is separate from the desktop's back/forward reading history.

The split-pane reader shows the PDF viewer on the left and chat, notes and related papers on the right. Drag the divider to resize the PDF and chat/notes panes. Per-source conversations persist locally, and **Notes** lets you save your own Markdown explanation. [Backups](backup-recovery.md) preserve the full library; [optional cloud sync](firebase-setup.md) has a narrower scope and separate consent controls.

## Projects, collections and notes

- **Projects**: workspaces for a research topic: sources, notes, chat history.
- **Collections**: organize sources in nested folders with drag-and-drop and Expand/Collapse All. Use **Sort by** to order papers by import date or title in either direction. Each collection and Unfiled remembers its own choice on this device.
- **Notes**: markdown notes at the project or source level, rendered by default, edit in place.
- **Highlights**: every annotation across a project, grouped by source, one click back to context, with **Create post** or **Open post** on each one.
