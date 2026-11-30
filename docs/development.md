# Development and tests

Use Git and Node.js 22 or newer. `npm ci` runs the build automatically through its prepare hook. After changing source code, rebuild with `npm run build`. The [developer guide](../CLAUDE.md) covers the source layout, commands and product constraints.

```bash
npm run typecheck
npm test
npm run build
npm exec --workspace frontend -- playwright install --with-deps chromium
npm exec --workspace extension -- playwright install --with-deps chromium
npm exec --workspace frontend -- playwright test
npm --prefix desktop test
npm run test:extension
npm run test:archive
npm run test:package
```

On a clean checkout, the build fetches the 66.5 MB English Wiktionary pack from the upstream asset release and verifies its size and SHA-256. Later builds reuse the verified pack in `data/dictionary/`. Desktop and npm packages include the pack and its attribution notice for offline lookup. The reader uses the same lookup and sense-ordering code as [Contextual Dictionary](https://github.com/andrepaim/contextual-dictionary). The optional native model has a separate download and cache.

`npm run build` builds the server, web reader, and extension, and creates a reproducible ZIP in `extension/package/`. The server serves that matching ZIP from its Extension page. `test:package` installs a real tarball into a temporary prefix and exercises guided pairing, chat, and note saving outside the checkout. Extension browser tests use their workspace’s bundled Chromium; all automated AI calls use fixtures.

`npm test` runs Node's test runner through `tsx`, fails when no tests are found, and enforces the configured c8 coverage thresholds. Playwright starts the compiled Fastify server using an isolated temporary data directory. Set `PLAYWRIGHT_EXECUTABLE_PATH` to use a system Chromium installation.

Documentation-only CI runs link checks, credential scanning and tests of the change classifier. Application builds, browser suites, Firebase contracts and native packaging are skipped when the entire change is limited to documentation/media. Code, tooling, workflows, dependency inputs and shipped agent skills keep full validation; manual Windows checks always run.

Desktop packages are built and validated as described in the [desktop build guide](../desktop/README.md) and the [Linux quickstart](linux-quickstart.md#download-or-build). The [architecture overview](architecture.md) shows how the surfaces share one core.
