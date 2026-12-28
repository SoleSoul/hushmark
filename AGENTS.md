# Agent Instructions

This is the canonical Hushmark codebase. GitHub Releases publish an unsigned standalone Windows executable and an unsigned Universal macOS DMG. The shared reader runtime also supports Linux, with an AUR package maintained outside this repository; other first-party Linux package formats have not been selected.

Hushmark is a calm, minimalist Markdown reader. Platform-specific behavior and packaging must remain behind clear platform boundaries.

Keep platform-specific behavior isolated. Windows registry, setup/install, Open With, right-click, and Default Apps behavior must not be mixed into core reader, Markdown rendering, or navigation logic.

Preserve the product restraint:

- No editor.
- No toolbar.
- No tabs.
- No recent-files surface.
- No file tree.
- No reader settings surface unless explicitly requested.

Prefer small, behavior-preserving changes that follow the existing Rust + Tauri 2 + vanilla TypeScript structure. Do not bump the app version unless the work is an intentional tester-visible release.

Before claiming success, run the relevant checks for the change. For docs-only changes, at least inspect the diff and run `git diff --check`. From the repository root, prefer `npm run build`, `npm test`, `npm run test:e2e` (browser tests; Chromium locally), `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`, `cargo test --manifest-path src-tauri/Cargo.toml --quiet`, and `npm run tauri -- build` when the touched area warrants it. GitHub Actions runs the build, tests, formatting, `cargo clippy -- -D warnings`, the browser tests in each platform's closest engine (Edge on Windows, WebKit on macOS, Chromium and WebKit on Linux), and the native tests for every push and pull request, and a weekly dependency audit fails on high-severity npm advisories and any RustSec vulnerability.

The project owner cannot test by hand on three operating systems. Do not hand back manual test steps or make a release depend on them: cover each change with automated tests, including the native tests in `e2e/native`, which drive the real app on Windows, macOS, and Linux in CI. State plainly what no test reaches. See "Tests Instead Of Manual Checks" in `docs/release-checklist.md`.

Do not claim Windows or macOS validation from local builds on another system; GitHub Actions provides it.

Windows setup, self-install/update, and shell integration are Windows-only. Linux installation, updates, desktop integration, icons, and MIME registration belong to distribution packaging and must not appear as in-app setup flows.

macOS lifecycle, menu, Finder events, bundle metadata, icons, signing, and notarization belong behind macOS platform boundaries. Do not add Windows-style setup or install management to the Mac app.

The reader deliberately remains light on every platform. Do not infer or add a dark palette from operating-system appearance without an explicitly accepted shared reader design.

Do not store project decisions in hidden agent/tool memory. Durable context belongs in tracked repository docs.

Commit directly to `master` with a linear history: no merge commits and no pull requests unless explicitly requested. Commits are authored by the project owner; do not add `Co-Authored-By` or other agent attribution trailers to commit messages. Use a short imperative subject line, with a wrapped body when the reason is not obvious.

Start here:

- `docs/project-context.md`
- `docs/reader-design.md`
- `docs/markdown-support.md`
- `docs/windows-integration.md`
- `docs/linux-support.md`
- `docs/macos-support.md`
- `docs/document-view.md`
- `docs/printing.md`
- `docs/roadmap.md`
- `docs/release-checklist.md`

## Handoff between sessions

`HANDOFF.md` at the top (local, excluded from git in `.git/info/exclude`)
says where the last session left off, whichever agent ran it. It holds
only transient work left to be done that doesn't belong in the tracked
docs, and is empty otherwise. Read it before starting. Before finishing
(a task done, or work left uncommitted), rewrite it with what is left:

- the git state: unpushed commits, and each uncommitted change with what
  it is, which request it came from and whether the user approved it;
- open threads: unfinished work, questions waiting for the user, things
  left untested.

Keep it the current state, not a log: drop what is done, and leave the
file empty when nothing is left. Durable context goes in the tracked
docs, not here. If the working tree has changes it doesn't explain, find
out whose they are (ask the user, or search your earlier sessions)
before committing or reverting them.
