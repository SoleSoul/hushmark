# Hushmark Project Context

Hushmark is a small Markdown reader built with Rust, Tauri 2, and a minimal vanilla TypeScript frontend. It opens Markdown files into a quiet reader view with restrained typography, limited chrome, and operating-system file integration.

This repository is the canonical Hushmark codebase. GitHub Releases publish an unsigned standalone Windows executable and an unsigned Universal macOS DMG; Windows remains the only in-app setup/integration surface. The shared reader code also supports Linux runtime builds, with an AUR package maintained downstream in a separate repository. Other first-party Linux package formats have not been selected. Linux desktop integration belongs in packaging rather than in-app setup.

## What Hushmark Is Not

Hushmark is not a Markdown editor, IDE, note workspace, browser, Electron app, or general file manager. Do not add editor/source mode, split view, toolbars, tabs, recent files, sidebars, file trees, or reader settings unless explicitly requested.

## Current Accepted Feature Set

- Open a Markdown file from the first positional command-line argument.
- Open `.md` and `.markdown` files through the native Tauri dialog with the platform-standard Open shortcut.
- Open top-level Markdown files by drag/drop.
- Show a restrained book-contents Home / Help page when no document is open, and return to it with the platform shortcut through normal Back/Forward history.
- Show a Windows setup affordance on Help with a same-position Back action from Setup. Use a quiet `Setup` label when the installed copy is current, and action-specific Install, Update, Downgrade, or Reinstall labels when attention is useful.
- Render Markdown in Rust with `pulldown-cmark`, then sanitize HTML with `ammonia`.
- Pre-parse valid `---`-delimited YAML front matter and render it as sanitized metadata before the untouched Markdown body.
- Support CommonMark-style Markdown plus tables, strikethrough, read-only task lists, locally typeset TeX mathematics using `$...$` and `$$...$$` delimiters, and offline fenced Mermaid diagrams.
- Lay out right-to-left and left-to-right text per block: each top-level block takes its direction from its first strong letter, an explicit authored `dir` wrapper wins, and code and mathematics stay left to right.
- Generate heading anchors and handle same-document `#fragment` history.
- Open safe relative `.md` / `.markdown` links inside Hushmark under the starting document folder.
- Open external `http`, `https`, and `mailto` links in the system app.
- Resolve safe local Markdown image paths and embed them as `data:` URLs.
- Preserve controlled table alignment classes.
- Print an open document with the platform-standard shortcut through the native WebView print dialog.
- Zoom all open-document content uniformly from 50% to 200% and switch between the default Page layout and an uncapped Full Width layout without adding reader chrome. Keep their text edges identical at the default window size and 100% zoom.
- Preserve semantic reading positions across document reflow, layout changes, zoom changes, and Back/Forward navigation.
- Reload the shown document when its file changes, or on request, keeping the reading position and history.
- Disable the internal WebView context menu.
- Provide per-user Windows install, Open With, right-click integration, and complete Hushmark-owned uninstall behavior without admin rights.
- Keep in-app setup/integration unavailable on Linux; Linux setup belongs in packaging rather than the reader app.
- Use a native macOS menu, lifecycle, Finder open-document events, Viewer/alternate file registration, and DMG drag-to-Applications distribution without an in-app setup flow.

For detailed behavior, see `docs/markdown-support.md` and `docs/windows-integration.md`.

## Architecture Overview

- `src-tauri/src/document_parts.rs`: Source preprocessing, YAML front matter parsing, metadata rendering and sanitization, and Markdown body offsets.
- `src-tauri/src/document.rs`: Markdown loading, body rendering and sanitization, local images (embedded by the sanitizer's attribute filter after its URL checks, for Markdown and raw HTML alike), heading anchors, linked-document validation, and Rust tests.
- `src-tauri/src/placeholders.rs`: Unguessable placeholder tokens that carry Hushmark-generated markup (heading ids, alignment and math classes, Mermaid fences, task markers) through whole-document sanitization, replaced in a single linear pass afterwards.
- `src-tauri/src/setup.rs`: Windows-only install/setup integration, registry handling, setup status, and deferred self-uninstall cleanup. The module and its Tauri commands are compiled only on Windows.
- `src-tauri/src/startup.rs`: Platform-neutral first-positional-argument parsing. There is no setup command-line mode.
- `src-tauri/src/external_links.rs`: External URL allowlisting before Tauri opens approved links with the system default application.
- `src-tauri/src/identity.rs`: Shared display identity plus Windows-gated integration identifiers.
- `src-tauri/src/lib.rs`: Tauri command and plugin registration plus startup platform capabilities.
- `src-tauri/src/macos.rs`: macOS-only native menus, window lifecycle, Dock reopen behavior, Finder open-document events, and native menu state.
- `src/main.ts`: Reader controller: startup, view rendering, link actions, WebView history integration, keyboard and wheel commands, drag/drop, and capability-gated home setup affordance.
- `src/navigationHistory.ts`: Pure Back/Forward entry list and Hushmark history-state validation, independent of the DOM and WebView history.
- `src/documentWatch.ts` and `src/documentReload.ts`: Detecting that the shown file changed, and keeping the reader's place when its new contents replace the old.
- `src/documentPresentation.ts`: Off-screen article preparation (math, Mermaid, image decoding) and post-display position restoration.
- `src/links.ts`: Pure document link classification and same-document fragment lookup.
- `src/wheelZoom.ts` and `src/windowTitle.ts`: Ctrl+wheel zoom step accumulation and platform-aware window titles.
- `src/platformShell.ts`: Platform-neutral shell contract and no-op/default implementation; dynamically loads platform code only when required.
- `src/macos.ts`: Narrow macOS implementation of the frontend shell contract for native menu commands, printing, state, and queued Finder document opens.
- `src/documentView.ts`: Platform-neutral document zoom/layout calculations and rendered-structure reading-position capture/restore.
- `src/mermaid.ts`: Lazy, bounded Mermaid rendering, strict renderer configuration, isolated SVG images, and readable-source failure fallback.
- `src/homeView.ts`: Platform-neutral home and keyboard-contents page rendering.
- `src/setupView.ts`: Setup screen rendering and setup actions.
- `src/types.ts`, `src/dom.ts`, and `src/product.ts`: Shared frontend types, DOM helper, and frontend product labels.
- `src/styles.css`: Reader, print, empty/error state, and setup styles.
- `src-tauri/capabilities/default.json`: Tauri permissions, including dialog access.
- `src-tauri/tauri.macos.conf.json`: macOS-only app/DMG, Viewer association, icon, hardened-runtime, and deployment-target configuration.

Keep Tauri JavaScript and Rust plugin versions aligned. Dialog support is currently pinned in npm and Cargo metadata. The Rust-only opener plugin provides shared operating-system external-link access behind Hushmark's URL allowlist.

Windows and macOS release artifacts are built and tested through GitHub Actions. Linux checks remain useful for the shared reader, but they are not substitutes for native Windows or macOS validation.

## Version And Releases

Use human-readable patch versions for public releases and explicitly shared prerelease builds. `package.json` is the version source of truth, and `src-tauri/tauri.conf.json` reads it directly. Use `node scripts/version.mjs <version>` to update `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, and `src-tauri/Cargo.lock` together, then add the matching `CHANGELOG.md` entry. CI runs `node scripts/version.mjs --check` to catch drift.

Do not bump the version for docs-only changes, internal refactors, or other behavior-preserving maintenance unless a release or shared prerelease build is being prepared.

## Design Principles

- Reader-first, calm, and small.
- Prefer native platform and WebView behavior over custom UI machinery.
- Keep platform-specific behavior isolated from the core reader, Markdown rendering, and navigation logic.
- Keep Windows setup useful but out of the document reading path; do not create an equivalent in-app setup/update flow on Linux.
- Make security and path handling conservative.
- Prefer current repo state over historical handoff notes when they conflict.
- Keep documentation concise enough for future agents to read.

See `docs/reader-design.md` for the focused design note.

## Known Limitations

- Frontend unit tests (Vitest, `npm test`) cover pure logic such as navigation history, link classification, shortcuts, and view preferences.
- Browser tests (Playwright, `npm run test:e2e`, in `e2e/`) run the built frontend, under the Content Security Policy from `src-tauri/tauri.conf.json`, against a fake Tauri backend that serves example documents exported by the Rust renderer. They cover navigation, reading-position restoration, zoom and layout, links, the file picker, drag and drop, printing, mathematics, Mermaid, images, and the macOS frontend shell (shortcuts, menu commands, Finder open events, menu state). CI runs them in Edge on Windows, WebKit on macOS, and Chromium and WebKit on Linux. They do not exercise the Rust shell, native dialogs, menus, or OS integration, which the native tests cover.
- Native tests (`e2e/native/`, run by CI on every platform) start the real app and drive it through the operating system: xdotool on Linux, SendInput and UI Automation on Windows, System Events on macOS. With `HUSHMARK_TRACE` set, the app prints the commands its frontend sends, which shows whether a key press reached the reader or restarted the WebView; the variable has no effect when unset. They take over the keyboard focus and, on Windows, install and remove Hushmark, so they refuse to start outside CI unless `HUSHMARK_NATIVE_TESTS=1` is set. Releases rely on these tests rather than manual checks; `docs/release-checklist.md` lists what is not covered.
- CI also launches the real debug app on each platform with `HUSHMARK_LAUNCH_CHECK=1` and the Mermaid and mathematics examples. With that variable set, the frontend (`src/launchCheck.ts`) reports what rendered and the app exits with the result, catching startup, WebView, and bundled-asset failures. The variable has no effect when unset.
- Markdown support is intentionally limited; Hushmark is not full GitHub-Flavored Markdown. See `docs/markdown-support.md`.
- Windows default-app assignment remains user-controlled. Hushmark registers itself as a candidate for Open With, but the setup page does not try to guide or automate default-app selection.
- Linux packages should own installation, updates, desktop integration, icons, and MIME registration. See `docs/linux-support.md`.
- The macOS release DMG is unsigned, so Gatekeeper may require users to approve its first launch manually. Developer ID signing and notarization remain a possible future improvement.
- Sanitizing extremely deep HTML nesting is quadratic inside the sanitizer's HTML parser: about 100,000 nested blockquotes or raw `<div>` elements (a crafted file near 100 KB) take roughly 30 seconds to render. Realistic documents are unaffected, and rendering does not crash at any tested depth. The window stays responsive meanwhile, and the reader can open something else. Possible further mitigations are tracked in `docs/roadmap.md`.
- Same-document fragment history currently re-renders during popstate restoration. This is acceptable while the reader has little transient DOM-only state.
- Document zoom and layout intentionally reset to Page at 100% on every launch so Hushmark always opens with its paper-like reading baseline.
- The reader deliberately remains light when the operating system uses a dark appearance; dark mode is not accepted until it has a shared reader design.
- Release binaries are unsigned unless a signing step is added, so Windows SmartScreen and macOS Gatekeeper may warn users.

## Focused Docs

- `docs/reader-design.md`: Product restraint and reader design boundaries.
- `docs/markdown-support.md`: Markdown feature baseline, link behavior, anchors, fixtures, and limitations.
- `docs/windows-integration.md`: Install path, registry keys, setup behavior, and Windows tests.
- `docs/linux-support.md`: Linux runtime policy, package responsibilities, and remaining validation.
- `docs/macos-support.md`: Native Mac behavior, Finder integration, Universal DMG builds, signing, and tests.
- `docs/printing.md`: Printing behavior, stylesheet policy, and tests.
- `docs/document-view.md`: Document layout, zoom, reading-position, and launch-default behavior.
- `docs/table-layout-optimization.md`: Research note on possible minimum-height table sizing beyond the current browser algorithm.
- `docs/roadmap.md`: Active ideas and possible future work.
- `docs/quality-review-2026-12.md`: Defects found in the December 2026 review, with their causes and fixes.
- `docs/release-checklist.md`: Repeatable GitHub release and prerelease-build process.
