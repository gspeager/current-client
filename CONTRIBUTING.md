# Contributing to Current Client

Thanks for helping. This covers what belongs in Current Client, how to build and test it, and the rules every change has to follow.

## What belongs here

Current Client is a complete Git client for a developer working on their own machine. Changes that make that better — Git workflows, history, diffs, conflicts, performance, accessibility, platform support — are welcome. Team-collaboration features (shared reviews, comments, planning) are out of scope for this repository.

Before starting something large, open an issue to talk it through. Small fixes can go straight to a pull request.

## Privacy rules

These are not negotiable, and a change that breaks one won't be merged:

- No telemetry, analytics, tracking, advertising or remote logging.
- Current Client never chooses a network destination itself. It only connects to destinations the user or their company configured: a repository's Git remotes, the servers those remotes are hosted on, and an issue tracker the user configures by its address, such as the team's Jira site, cloud or self-hosted. On a network where every remote and tracker is internal, nothing Current Client does leaves that network.
- No vendor or third-party endpoints: no websites, CDNs, AI services, update servers or sign-in through an outside provider. The one exception is the **Check for updates** button in Settings, which reads github.com's releases page only when clicked (`internal/update`); nothing else may contact a destination the user didn't configure.
- Any network traffic beyond a Git operation the user starts is off by default. That covers background fetch, integrations such as the GitHub or GitLab API on a remote's own host, and an issue tracker's API. Each one is turned on only by a deliberate choice, is clearly visible when on, can be locked off by `policy.json`, and works with self-hosted servers. A tracker's address alone, used only to build links, contacts nothing. How host integration keeps to this is in [docs/integrations.md](docs/integrations.md).
- No automatic update checks or crash-report uploads: the Settings button runs on its click alone, never at start-up, on a timer or in the background, and remembers nothing between launches.
- No avatars or downloaded images; people are shown as local initials badges.
- No custom credential storage. Use Git's own mechanisms (credential helpers, SSH agent). Never log credentials, tokens or keys.

## Building and testing

You need Go 1.26+, Node.js 18+, the [Wails v3 CLI](https://wails.io/quick-start/installation/) at the version in `go.mod`, and Git 2.23+.

```bash
wails3 dev                                     # run with hot reload
go test . ./app/... ./core/... ./guide/... ./internal/... # Go tests
cd frontend && npm test                        # frontend tests
cd frontend && npm run lint && npx prettier --check src
wails3 build                                   # production build
```

Scope Go commands to `. ./app/... ./core/... ./guide/... ./internal/...`; `./...` also walks iOS/Android scaffolds Wails may generate under `build/`, which don't compile on their own.

GitHub runs the tests, lint and frontend build on Linux for every pull request, and both of its jobs have to pass. The same checks run on Windows after a merge to `develop`, where they take much longer. If your change touches paths, line endings, file locking or how processes start, a maintainer can run them on a branch of this repository before merging:

```bash
gh workflow run windows.yml --ref <branch>
```

For changes that could affect performance, run the opt-in large-repository timing check. It generates a 50,000-commit, 20,000-file repository and times the calls the UI makes:

```bash
LARGE_REPO_TIMING=1 go test -run TestLargeRepoTiming -v ./app
```

If you change dependencies, regenerate and check the third-party notices:

```bash
wails3 task notices
wails3 task notices:check
```

`core/` is a library other modules import, so its exported API changes carefully. Check it against the newest tag before opening a pull request; an incompatible change needs a reason in the PR:

```bash
wails3 task api:check
```

Add tests with your change: Go unit tests for parsing and logic, integration tests against real temporary Git repositories (never a hosted account), and component tests for UI behavior. Tests share their Git helpers through `internal/gittest`, the one `internal/` package `core/`'s tests may import, since tests aren't built into `core/`. A package whose tests run git starts them with `func TestMain(m *testing.M) { gittest.Main(m) }`, so your own Git config (a `diff.tool`, signing, a hooks path, a credential helper) can't change a result; a test that needs a global setting writes it to the `.gitconfig` in `gittest.Home(t)`.

## How the code is organized

- `core/` — the reusable library: runs Git (`core/gitexec`), parses its output (`core/git`), diffs, the commit graph, identity badges, opening repositories, changelogs from Conventional Commits, undo, conflict prediction, Read through, the staged-change checks, and the GitHub, GitLab, Jira and OpenProject clients (`core/hostapi`). It must not import `internal/`, `app/`, Wails or the settings file; pass it the values it needs.
- `internal/` — app-only code: settings, `policy.json`, platform integration, file watching, terminals, tasks, notes, the update check, and Explore's Structure.
- `app/` — the Wails services the frontend calls. Keep them thin: rules that don't need Wails go in `core/`, or `internal/` when app-only. `main.go` only creates the window and registers `app.Services()`. Files are named for what they hold: `HostService`'s start with `host`, another service's host-only part is `<file>_host.go`, and the `nohost` build's stubs are all in `nohost.go`, for the seams `hostseams.go` lists.
- `frontend/` — React + TypeScript. The frontend never runs commands or touches the file system; everything goes through the Wails bindings. Other apps can mount it through `frontend/src/embed.ts`, so its styles stay scoped to the `.current-client` root and it imports bindings as `@current-client-bindings/…`, never by relative path.
  - `frontend/src/features/<area>/` — one folder per area of the app (`working-copy`, `diff`, `history`, `branches`, `explore`, `read-through`, `host-changes`, `inbox`, `settings` and the rest), holding that area's view, components, hooks and helpers together. Features import the generated bindings directly.
  - `frontend/src/components/`, `lib/`, `styles/` — what more than one area uses: design-system controls and form fields, the app shell (header, navigation pane, status bar, dialogs), shared Git elements such as branch pills and identity badges, and general hooks and helpers. Code moves here once a second area needs it.
- `guide/` — the user guide, plain HTML under `guide/pages/`, built into the app and published at gitcurrent.com. A change to what users see updates its pages in the same pull request, with `search-index.js` beside them. Screenshots are of the dark theme only. `guide_test.go` checks that every link and image is there and that nothing loads from the network.
- `examples/embed/` — a host app that embeds Current Client. It has its own Go module; build and test it after changing `app/`, `CurrentClientApp` or anything it imports.

The settings file (`internal/config`) is versioned. If a change renames, removes or reshapes a field, bump `CurrentVersion` and add a migration step in `config.go`, so existing settings files keep working; adding a new optional field needs neither.

All Git commands go through `core/gitexec`. Arguments are always passed as a list, never built into a shell string.

## Code style

- Write the least code that does the job clearly. Don't duplicate logic; prefer a well-known package over custom code.
- Comments only where the code can't say it: an invariant, a non-obvious constraint, a reason. No comments that restate a name or signature.
- Go: `gofmt`. Frontend: ESLint and Prettier as configured.
- Styles are SCSS. Colors, spacing and sizes are CSS custom properties (`--token`), so light and dark themes can switch at runtime. Class names are lowercase with single hyphens.

## Design rules

- The theme is **Linen**, light and dark. Its tokens are in `frontend/src/styles/tokens/`; use the one named for the job, not the one whose color fits.
- Figtree for interface text; Fragment Mono for data (paths, hashes, diffs, counts, branch names). Fragment Mono has one weight, so color carries the emphasis.
- The page is `--background`; cards, panes, fields and menus are `--surface` with a `--line` border; the title bar, sidebar, status bar and code wells are `--surface-sunken`.
- One filled `--accent` button per view, for its primary action. Links, hashes and PR numbers are `--accent-text`, a selected row is `--accent-soft`, and your own branch is `--accent-mark`.
- A status is an icon and a word on its soft color, never color alone. A filled red button only confirms something destructive.
- Controls use the existing height tokens; don't add new sizes.
- **Motion explains a change.** Something moves only to show what changed, where it went, or that it's happening now. Never as decoration, and never on load.
- **Short, and once.** A control answers within 150 ms (`--dur-base`). Something that opens, folds or changes place may take up to 180 ms (`--dur-move`). No bounce, overshoot, shimmer or items arriving one after another.
- **One thing at a time.** A change moves one part of the window, as a whole. When many elements change together, such as a map redrawn or a long list reordered, they switch at once.
- **One live mark on screen.** Only something happening now may keep moving, such as the file being written this second. It's one small mark that brightens and dims over two seconds or more, and it stops when the activity does, when the window is hidden, and when it's paused. An action someone started may also show one working sign, a turning icon or a thin moving line, where it was started. It stops when the action does.
- **Motion never makes anyone wait.** Text, diffs and lists appear at once, scrolling isn't animated, and a click or key takes effect while something is still moving.
- **It's never the only sign.** What motion shows is also there in words, shape or color once it stops. With `prefers-reduced-motion`, everything changes at once, and a live mark or working sign holds still.
- **Dragging:** a row being dragged follows the pointer, and rows it passes move out of its way within 150 ms. A drop has no settle animation.
- File paths truncate from the left so the file name stays visible.
- Labels are short and factual ("Unstage hunk", "Discard"), sentence case, no exclamation marks.
- **Data pictures only.** A picture is drawn from the repository's data, such as the commit graph, the activity calendar or a map of the code. No illustration, photography, empty-state art, gradients or avatars. The product mark is the one exception, used small on first run and when a clean repository has nothing to show.
- **Folders have colors of their own:** eight (`--folder-1-*` to `--folder-8-*`), each in four steps, and a neutral (`--folder-other-*`) for every folder past the eighth. Lane colors stay with branches and identity colors with people. More is a step further from the ground: lighter in dark, darker in light. A folder keeps its color while a filter, a period or a slider changes, and in every mode of Explore.
- **Color is never the only sign of a folder.** It also has its name and a gap around it, and what a step says is also in words.
- **One tab, Explore.** Views of the code, such as the Code map and Structure, are its modes, so the tab bar grows by one. Peer review lives in Pull requests. Reading a branch before it goes to peers is **Handoff**, which holds Read through, the worktree board and the conflict grid, and shows Explore's views fixed to its own branch and target.
- **Explore's modes share what's being compared and the selected folder,** and nothing else.
- **A host app can hide Explore** with a `hideExplore` prop, as `hideTerminal` hides the terminal.
- **Structure may read what a file uses and defines,** such as its imports and type names. Completing, editing or explaining code is out of scope.

## Commits and pull requests

- Branch from `develop` and open pull requests against `develop`. `main` only receives releases, merged from `develop` (see [RELEASING.md](RELEASING.md)).
- Pull requests are squash-merged, and the title becomes the commit on `develop`, so write the title as one short line in [Conventional Commits](https://www.conventionalcommits.org) form (`feat(history): filter commits by type`, `fix: keep lane color after rebase`), with `!` for breaking changes. No phase or ticket numbers. Current Client builds its changelog from these. Commits inside the pull request can be informal.
- Sign off every commit (`git commit -s`). This certifies the [Developer Certificate of Origin](https://developercertificate.org/): that you wrote the change or have the right to submit it under the project's license.
- By contributing you agree your work is licensed under the [Apache License 2.0](LICENSE).
- Keep pull requests focused on one change, and fill in the template.
- Documentation moves with the code but is published at release. Don't edit CHANGELOG.md in a pull request; its section is written in the release step from the squash titles. After a user-facing pull request merges, update the [wiki](https://github.com/gspeager/current-client/wiki) in its own clone on a branch named after the next version (for example `0.4.0`), one commit per page topic. GitHub renders only the wiki's `master`, which receives that branch in the release step, so the published wiki always describes the released app.

## Reporting bugs and security issues

Use the bug report template and include the output of Settings → Diagnostics → **Copy diagnostics**. For security issues, follow [SECURITY.md](SECURITY.md) instead of opening a public issue.
