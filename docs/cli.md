# Command line and agent skill

- **CLI**: manage projects, sources, collections and notes, list highlights, search indexed text, and ask questions with `pdfpal`; use `--json` for scripting.
- **ChatGPT / Claude Code / Codex skill**: let an agent drive projects, sources, collections, and notes directly (see [Agent skill](#agent-skill)).

This guide covers the standalone CLI from a source checkout. The Windows app bundles its own `pdfpal` command that connects to the running app; see the [Windows CLI guide](windows-cli.md). The Linux desktop package installs `pdfpal-desktop-cli`; see the [Linux quickstart](linux-quickstart.md#bundled-cli-and-npm-coexistence).

## Run from a source checkout

The CLI is currently installed from this repository; a release is **not yet available from the npm registry**. The [source installation](../README.md#linux-and-wsl) commands include the current reader and Kindle companion and do not install Electron or desktop build tooling.

`npm start` starts the local server at `http://localhost:8200` and opens the reader in your browser. To run without opening a browser, use `npm start -- serve --no-open`.

From the checkout, run CLI commands with `npm start --`, for example:

```bash
npm start -- project list
```

To use the shorter `pdfpal` command shown in the CLI and agent examples below, optionally link it from the checkout:

```bash
npm link
pdfpal --help
```

Keep the checkout in place when using this link. AI features use your assistant’s existing authentication and provider allowance.

## CLI

The examples below use the optional `pdfpal` command from the [source setup](#run-from-a-source-checkout). Without `npm link`, run them from the checkout with `npm start --` in place of `pdfpal`.

```bash
pdfpal project create "My Research"
pdfpal source add "My Research" https://arxiv.org/abs/1706.03762
pdfpal collection create "My Research" "Core Papers"
pdfpal source list "My Research"
pdfpal note create "My Research" -t "Summary" -c "Key findings..."
pdfpal ask "My Research" "Compare the main methods"
```

Commands accept a UUID or an exact case-insensitive title. Ambiguous titles are rejected. Add `--json` for machine-readable output. `pdfpal ask <project>` reads the question from stdin when the question argument is omitted.

## Agent skill

`skills/pdfpal-cli/` documents the full CLI (flags, exit codes, selector rules) so an agent can drive it directly; see [Research with an agent, then read](../README.md#research-with-an-agent-then-read) for what that looks like in practice. It does not search for papers itself; that's the agent's job, using its own tools.

For the Windows ChatGPT app, use [Command line & ChatGPT setup](windows-cli.md) and verify **Pdfpal CLI** appears under **Skills → Installed**. A local skill requires a session with local execution access; installing it does not connect a browser-only chat to your PC. If the app uses WSL, follow the [distribution-specific setup](windows-cli.md).

For the Linux/WSL source setup, install it for Claude Code and Codex using the existing source installer (symlinks into `~/.claude/skills/` and `~/.codex/skills/`):

```bash
npm run skill:install
```

Run `npm run skill:uninstall` to remove the symlinks.

## Research with an agent

Asked to research a topic and build a project, an agent finds the papers with its own tools, then drives the real CLI to build the project. For example:

```bash
pdfpal --json project create "Efficient Attention"
pdfpal --json source add <project-id> "https://arxiv.org/abs/1706.03762"
pdfpal --json source add <project-id> "https://arxiv.org/abs/2009.06732"
pdfpal --json collection create <project-id> "Core Papers"
pdfpal --json source file <project-id> <source-id> <collection-id>
```
