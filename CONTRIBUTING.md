# Contributing to Hornwall

Thank you for your interest. Anyone can contribute.

## How it works

1. For a small fix, open a pull request directly.
2. For a larger change, open an issue first and describe what you want to do. This prevents work that cannot be merged.
3. Fork the repo and create a branch from `develop`.
4. Make your change and add or update tests.
5. Run `npm test`. All tests must pass.
6. Open a pull request against `develop` and fill in the template.

## What happens to your pull request

- Automatic tests run first.
- A maintainer reviews the change. You can expect a first answer in about one week.
- The maintainer can ask for changes, merge it, or close it with a reason.

## Good places to start

- Issues with the label `good first issue`.
- Filter and rule improvements.
- YouTube changes its ad system often. Fixes for `src/content/scriptlet-youtube.js` are valuable.

Maintainers set the version number. Do not change it in your pull request.

## Getting started

1. Fork and clone the repo. The unit tests need only Node 22 or later.
2. Load unpacked: open `chrome://extensions`, enable Developer Mode, choose
   "Load unpacked", and select the repo root.
3. Optional, for the browser smoke test:
   ```
   npm install
   npx playwright install chromium
   ```
4. Optional, to rebuild the filter rules (requires network access):
   ```
   npm run build:rules
   ```

## Running checks

- Unit tests: `npm test`
- Smoke test (loads the extension in Chromium): `npm run smoke`

Please make sure `npm test` passes before opening a pull request.

## Guidelines

- Vanilla HTML/CSS/JS for the UI, no framework or bundler.
- User-facing copy uses plain punctuation (no em dash) and sentence case.
- Use the custom modal and dropdown components in `src/ui/`, not native
  `confirm`, `alert`, `prompt`, or `<select>`.
- Keep pure logic in small, testable modules under `src/lib/` with tests in
  `tests/`.
- One logical change per commit, with a clear message.
- Do not copy code from projects with a license that does not fit the MIT license, such as GPL.

## Branching model

- `main` is the stable branch. Every release is tagged from `main`.
- `develop` is the integration branch. Open pull requests against `develop`.
- Create a short-lived branch per change, named by type:
  - `feature/<short-name>` for new capabilities
  - `fix/<short-name>` for bug fixes
  - `docs/<short-name>` for documentation
  - `filters/<short-name>` for rule or filter-list improvements
- When work is ready, PR your branch into `develop`. `develop` merges into `main` for releases.

## Conduct and security

- Everyone who takes part follows the [Code of Conduct](CODE_OF_CONDUCT.md).
- Report a security problem in private. See [SECURITY.md](SECURITY.md).

## Versioning (maintainers only)

The version in `package.json` and `manifest.json` is kept in sync and bumped on
every push to `main`. Maintainers enable the shared git hook once after cloning:

```
npm run setup:hooks
```

With the hook enabled, a push that has not advanced the version will bump the
patch version, commit it, and ask you to push again. To bump manually:

```
npm run bump          # patch
npm run bump:minor
npm run bump:major
```

Each version tag creates a release with the packaged extension attached.
