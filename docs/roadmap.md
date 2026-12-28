# Hushmark Roadmap

This roadmap is not a contract. It is a short parking lot for likely next work and ideas that may be accepted, changed, or rejected later.

## Near-Term Release Readiness

- Keep `CHANGELOG.md` current under `Unreleased` for user-visible changes.
- Run the release checklist before publishing any GitHub release or explicitly shared prerelease binary.
- Rely on CI's browser tests in each platform's engine for shared reader changes, and smoke-test by hand only what the release checklist's Smoke Tests section names: platform-specific changes and areas automation cannot reach.

## Near-Term Linux Support

- Validate native title-bar appearance and window controls on GNOME Wayland after the Tauri 2.12 upgrade, without adding a custom title bar. The upgrade already restored compositor-drawn title bars on owbox; see `docs/linux-support.md`.
- Decide whether the WebKitGTK/NVIDIA DMABUF blank-window issue needs an app-level or package-level workaround before a public Linux release.
- Keep the checked-in desktop entry and icon aligned with downstream Linux packaging, and verify Markdown MIME associations when packaging changes.
- Validate file opening, Ctrl+O, drag/drop, document links, local images, external links, and navigation on Linux.
- Keep install, update, and desktop-integration ownership in Linux packaging; do not add an in-app setup flow.

## Deferred Failure Feedback

Design this from first principles before implementing it. Application-level failures must not become part of the rendered Markdown, change document layout, disturb scroll restoration, or make the reader feel transient and unstable.

The following user actions can currently fail without visible feedback:

1. An external web or email link cannot be opened by the operating system: "This link could not be opened."
2. The native file picker cannot be opened: "The file picker could not be opened. You can also drag a Markdown file into Hushmark."
3. A clicked link uses an unsupported destination: "This link is not supported. Hushmark can open web, email, and Markdown links."
4. A same-document link points to a missing heading: "That section could not be found in this document."
5. Drag-and-drop registration fails at startup: "Drag and drop is unavailable. Use Ctrl+O to open a Markdown file."
6. Windows Setup status cannot be loaded, causing its Help-page action to disappear: "Setup is unavailable. Hushmark could not read the current installation status."

Top-level file failures, linked Markdown file failures, startup failures, and Windows setup-action failures already have visible states. Malformed mathematics remains visible as its source with local error styling and a tooltip. Window-title failures are cosmetic and should remain non-interrupting.

## Near-Term macOS Release Readiness

- Complete the Intel Mac smoke test in `docs/macos-support.md`, including Finder while quit/running, Dock reopen, native menus, full screen, and reader fixtures under WebKit.
- Validate each GitHub-built Universal DMG on Intel and periodically on Apple Silicon hardware when available.
- Consider Developer ID signing, notarization, and stapling later if the unsigned release experience becomes too burdensome.
- Keep macOS installation and Finder integration bundle-owned; do not add an in-app installer, updater, or settings surface.

## Open Product Decisions

These came out of the October 2026 quality review. Each needs an explicit product decision before implementation; record the outcome here or in the focused docs.

### Reading behavior

A November 2026 comparison with zathura-markdown (a Markdown plugin for the zathura document viewer) found nothing to adopt from its rendering, which is weaker than Hushmark's, but showed that even a deliberately minimal reader ships reload, find, and a heading outline, and presents them without persistent chrome. That supported implementing Reload, and supports the table-of-contents view under Later Ideas.

- **Reload.** Decided and implemented December 2026: automatic reload when the file changes, and F5 / Ctrl+R / Command-R. See `docs/document-view.md`.
- **Find in page.** Ctrl+F opens the WebView's own find bar, which the project owner confirmed in December 2026 and considers sufficient. WebView2 provides one. WebKitGTK and WKWebView are not known to, so check Linux and macOS before listing Ctrl+F on Help or in the README.
- **Remembered zoom and layout.** Zoom and layout deliberately reset to Page at 100% on every launch. Reconsider remembering the last zoom level for readers who always need larger text; this would be persisted state, not a settings surface.
- **Dark appearance.** The reader stays light on every platform until a shared dark reader design exists. Decide whether to design one, for example a warm dark paper that follows the operating-system appearance.
- **Help shortcut.** Ctrl+H usually means History or Replace elsewhere. Consider adding F1 as a conventional alternative.

### Documents and Markdown coverage

- **Folder boundary.** Local images must stay inside the opened document's folder, and Markdown links inside the first opened document's folder, so `docs/guide.md` cannot show `../assets/diagram.png`. Consider a wider read-only boundary, such as the enclosing Git repository, and record the security reasoning.
- **Markdown extensions.** Candidates: footnotes (a `pulldown-cmark` option plus styling), GitHub alert blockquotes (`> [!NOTE]`), bare-URL autolinks, GitHub-compatible heading ids, and restrained syntax highlighting for fenced code.

### Suggestions from the December 2026 review

Product suggestions made alongside `docs/quality-review-2026-12.md`. None is accepted yet. They are in suggested order.

1. **Copy with the mouse.** The context menu is disabled entirely, so selected text can only be copied with the keyboard, or from the macOS Edit menu. A menu with only Copy, shown when text is selected, would be enough.
2. **Contents page.** The table-of-contents view under Later Ideas: opened by a key, shown like Home, and gone once a heading is chosen.
3. **Clickable bare URLs and restrained code coloring.** The two Markdown extensions with the most use in the sample below. Code coloring should stay within the reader's muted palette.
4. **Say that remote images use the network.** Opening a document requests its remote images, which tells their servers that it was opened. State this in the README, and consider whether a quiet reader should ask first.
5. **README and signing.** See Presentation and distribution below. The screenshot is the quick win; signing matters most once people outside the project install Hushmark.

Considered and rejected: making the actions on Home clickable. Home is meant to feel like a printed contents page; see `docs/reader-design.md`.

How often each feature appears in 687 distinct READMEs and changelogs from the project's npm and Cargo dependencies. Package documentation is not the same as readers' own notes, so treat this as a hint about order rather than proof of need:

| Feature | Documents |
| --- | --- |
| Fenced code with a language | 52% |
| Six or more headings | 46% |
| Remote images | 45% |
| Bare URLs | 25% |
| Tables | 9% |
| GitHub alerts | 1% |
| Footnotes, mathematics, Mermaid | under 1% each |

Of 769 links to a heading or anchor in the same document, 718 work, 37 would work only with GitHub-compatible heading ids, and 14 have no target.

### Dependencies

- **Tauri 2.12 follow-up.** Upgraded 2026-10-23 and shipped in 0.3.1 through 0.4.0 (Tauri 2.12.7), validated by CI and by hand on Linux. No manual check of Windows setup or of macOS menus and Finder events is recorded since the upgrade; do one the next time a Windows machine or a Mac is at hand, or when those areas change.
- **Mermaid 12 or 13.** No advisory requires it: since December 2026 an npm override makes Mermaid 11 use Hushmark's own KaTeX, which cleared GHSA-238p-pmpm-9mq7. Both majors need a decision first. Mermaid 12 raises its floor to Safari 17.4, above what the macOS 12 deployment target guarantees, and by default lays out and colors diagrams differently (`layout: dagre`, `theme`, and `look` settings keep the old appearance). Mermaid 13 is a rewrite that moves mathematics, HTML labels, and other features into plugins. Before accepting either, verify every diagram in `examples/mermaid-visual-inspection.md` at several zoom levels and in print, and remove the override if it is no longer needed.
- **Tauri 2.13.** Available since December 2026; Hushmark is on 2.12.7. A Tauri update calls for the native checks in the release checklist, so combine it with the 2.12 follow-up above.
- **Other updates.** The npm development tools and KaTeX were moved to their current majors on 2026-12-28. The Rust crates were updated only for advisories then, because most newer releases were days old; refresh them within their compatible ranges before the next release.

### Robustness

- **Deeply nested documents.** Sanitizing is quadratic in HTML nesting depth (measured 2026-10-23: 10,000 nested blockquotes take 0.3 seconds, 100,000 take 31 seconds; nested raw `<div>` elements behave the same). The cost is in the sanitizer's HTML parser, not in Hushmark code. Options: cap nesting depth before sanitizing, as browsers cap DOM depth; make the document-loading commands asynchronous so rendering runs off the main thread and the window stays responsive; or both. Either changes behavior for pathological files only.

### Presentation and distribution

- **README.** The screenshot predates current features and shows the README itself; the README also leads with packaging details rather than what Hushmark is for. Consider a current screenshot of a document with mathematics, a diagram, and a table.
- **Signing.** Unsigned builds trigger SmartScreen and Gatekeeper warnings, the largest first-run obstacle. Options include SignPath (free for open source) or Azure Trusted Signing on Windows, and an Apple Developer ID on macOS.
- **Package managers.** Consider winget and Scoop, a Homebrew cask (which may require signing), and Flathub, alongside the existing AUR package.

## Later Ideas

These are speculative unless a future request explicitly accepts them:

- Overlay controls that appear only when needed and do not become a persistent toolbar.
- Table-of-contents view generated from document headings. To avoid a sidebar, it could replace the document while open, like Home, toggled by a key, and jump to the chosen heading on activation, which is how zathura presents its outline. Hushmark already generates heading anchors and same-document fragment history for it to build on.
- Source/render toggle for inspection only, with no editing workflow.
- More Markdown fixtures or focused tests for parser, sanitization, image, link, and navigation edge cases.
- Frontend tests for setup affordance behavior and DOM-level rendering, if a DOM test environment proves worthwhile.
- Additional Linux package formats after a source-based package path is proven.

## Refactoring Ideas

- Keep setup UI in `src/setupView.ts`; avoid mixing setup concerns back into reader code.
- Keep Windows registry, ShellExecute, and setup/install behavior isolated behind platform gates or platform-specific modules.
- Extract Markdown rendering helpers only if `src-tauri/src/document.rs` becomes harder to reason about.
- Consider splitting `src-tauri/src/setup.rs` (Windows registry, install, and self-uninstall) into smaller modules; validate any change on Windows.

Refactors should be behavior-preserving unless the user asks for a visible product change.
