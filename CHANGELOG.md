# Changelog

## [Unreleased]

- Reload the open document automatically when its file changes, keeping the reading position.
- Make F5 and Ctrl+R (Command-R on macOS) reload the current document and keep its place and history, instead of restarting Hushmark.
- Make Ctrl+O, Ctrl+P, Ctrl+H, and Ctrl+L work while a Hebrew or other non-Latin keyboard layout is active.
- Respect `align` on raw HTML paragraphs, headings, and `<div>` wrappers, so centered README headers appear centered.
- Stop centering images automatically. An image now stays in line with its text, and a standalone image follows its paragraph's alignment.
- Update Mermaid to version 13. Diagrams open faster, more diagram types and formulas in flowcharts are drawn, and arrows, labels, and mind maps look somewhat different.
- Draw Mermaid diagrams with correct spacing, so arrows reach their nodes and author font sizes fit.
- Show large delimiters in formulas, such as `\biggl\{`, at their proper size.
- Keep headings and text between two leading `---` rules visible as Markdown instead of treating them as front matter.
- Show a document even when a remote image is slow or never loads.
- Read the first heading and front matter of files that start with a UTF-8 byte order mark.
- Show headings named "App" at their normal height, and let links reach them.
- Follow links to anchors written in raw HTML, such as "back to top" links in READMEs.
- Show local images whose links end in a query such as `?raw=true`.
- Keep the reading position when changing layout while the reading line falls between two paragraphs.
- Keep the window responsive while a document is being read, and show it even if the first document takes long. Going elsewhere meanwhile now cancels the document that is still being read.
- Print documents with wide tables at full size. One long path or identifier in a table no longer shrinks the whole printout or gets cut off.
- Make the keyboard's Refresh, Back, and Forward keys work on Linux.
- Update dependencies.

## 0.4.0

Right-to-left documents.

- Support right-to-left documents: paragraphs, headings, blockquotes, lists, tables, and front matter take their direction from their first strong letter, while code and mathematics stay left to right. Authored `dir` attributes are now kept, and Markdown inside an authored `<div dir="rtl">` wrapper follows the wrapper's direction.
- Update dependencies, including the HTML sanitizer fix for a published mutation cross-site scripting advisory (RUSTSEC-2026-0533) and Tauri 2.12.7.

## 0.3.2

Security update.

- Update the Markdown parser to fix published advisories (RUSTSEC-2026-0414 and RUSTSEC-2026-0433).

## 0.3.1

Performance, security, and platform update.

- Open large Markdown documents much faster. Rendering time no longer grows sharply with the number of headings, formulas, table cells, and task-list items.
- Show raw HTML images whose local file names contain characters such as `&`.
- Update Tauri to 2.12. On Linux Wayland desktops whose compositor draws title bars, Hushmark now uses the compositor's title bar, which shows the open document's name.
- Update the HTML sanitizer to fix published cross-site scripting advisories.
- Update the bundled Mermaid and KaTeX renderers, including a fix for a critical advisory in Mermaid's HTML sanitizer.

## 0.3.0

Native macOS support milestone.

- Add a native macOS application shell with Mac lifecycle behavior, menus and shortcuts, Finder document events, alternate Viewer registration, a dedicated ICNS icon, and Universal DMG configuration.
- Keep the shared reader and its Windows/Linux behavior intact behind a narrow platform-shell boundary.
- Support native Open and Print dialogs, document-aware window titles, Dock reopen, standard window closing, full screen, and Mac-specific navigation and view shortcuts.
- Build and attach an explicitly unsigned Universal macOS DMG alongside the Windows executable for GitHub releases.

## 0.2.0

Mermaid diagram support milestone.

- Render fenced `mermaid` diagrams offline with the official Mermaid renderer.
- Present diagrams as restrained document figures using Hushmark typography and a muted color palette while retaining Mermaid's native layout geometry.
- Preserve invalid diagrams as visible source and keep asynchronous diagram preparation compatible with reading-position restoration and printing.

## 0.1.14

Task-list, package-size, and language update.

- Render Markdown task lists as quiet, read-only checkboxes.
- Reduce the packaged mathematics font size by retaining only modern WOFF2 resources from KaTeX.
- Use consistent, calm product descriptions across Hushmark and its desktop metadata.
- Clarify Windows Setup, keyboard accessibility, and linked-document error text.

## 0.1.13

Mathematics, document layout, and Windows Setup navigation update.

- Render inline `$...$` and display `$$...$$` TeX mathematics with locally bundled KaTeX while preserving invalid formulas as visible source.
- Make document zoom scale text, images, and spacing uniformly while keeping Page and Full Width identical at the default window size and 100% zoom.
- Add a stable top-right Back action from Windows Setup to Help.

## 0.1.12

Windows update recovery and Markdown table sizing update.

- Explain how to recover when Windows cannot replace an installed Hushmark executable because another process or security software is holding it.
- Keep compact Markdown table columns readable while giving prose-heavy columns the remaining width and reserving within-word breaks for genuine overflow.

## 0.1.11

Home, document layout, and zoom update.

- Replace the empty state with a book-contents home and keyboard-help page, reachable with Ctrl+H and included in Back/Forward history.
- Add 50%-200% document zoom, Page and Full Width layouts, and reflow-resistant reading-position bookmarks without adding persistent UI chrome.

## 0.1.10

Windows setup, self-uninstall, and front matter refinement.

- Give nested YAML front matter clearer inline hierarchy while retaining compact rendering.
- Preserve author-intended line breaks and repeated spaces in front matter text values.
- Keep a quiet **Setup** affordance in the Windows empty state, with action-specific Install, Update, Downgrade, and Reinstall labels when the installed copy differs.
- Remove the setup command-line mode and the confusing Default Apps shortcut from the setup page.
- Allow the installed Windows executable to remove its own Hushmark registry integration and files after the app exits, without a downloaded uninstaller.
- Restyle Windows setup as an unframed, reader-aligned surface with restrained rules and less rounded UI.
- Replace expandable setup diagnostics with visible version/copy status and direct integration rows, using an inline confirmation only when the running installed copy removes itself.
- Reliably remove Hushmark's temporary update file and empty install directory during uninstall.

## 0.1.9

YAML front matter rendering update.

- Render valid `---`-delimited YAML front matter as a quiet, sanitized metadata block while preserving malformed or unterminated blocks as ordinary Markdown.
- Keep long unbroken prose tokens from widening the reader viewport.
- Present front matter as a compact document colophon instead of a full-width property table.

## 0.1.8

Printing and cross-platform reader typography update.

- Restore the Windows reader's Georgia body typography at a stable 17px size while preserving the current Linux body typography, and strengthen the shared heading hierarchy.
- Add document-only Ctrl+P printing through the native WebView print dialog with print-specific layout, code, table, image, and page-break handling.

## 0.1.7

Linux runtime compatibility update.

- Disable WebKitGTK's DMABUF renderer by default on Linux before GTK/WebKit initialization, fixing the observed NVIDIA/X11 blank window and labwc/wlroots Wayland protocol error.

## 0.1.6

Linux runtime preparation and reader typography update.

- Compile Windows setup and integration commands only on Windows, with no non-Windows setup command stubs.
- Add startup platform capabilities so non-Windows builds do not request or display Install, Update, or setup flows.
- Move command-line argument parsing out of the Windows setup module. `--setup` is recognized only on Windows and behaves like any other flag-shaped file argument elsewhere.
- Use Tauri's cross-platform opener for approved external links on Windows and Linux.
- Add the RGBA application icon and desktop-entry metadata needed for Linux packaging.
- Use local system fonts for reader typography, keep body and heading sizes stable while resizing, and soften link underlines until hover or keyboard focus.

## 0.1.5

Tester-visible README image compatibility update.

- Keep small badge-style images inline instead of centering each image on its own line.
- Resolve safe relative local image paths in sanitized raw HTML `<img>` tags using the same local-image safety rules as Markdown image syntax.
- Added visual fixture coverage for inline badges, Markdown GIF images, and raw HTML local GIF images.
- Documented the narrow raw HTML local image behavior and its security limits.

## 0.1.4

Tester-visible navigation consistency update.

- Add Hushmark Back/Forward history for same-document `#fragment` links.
- Add Alt+Right and BrowserForward support for Hushmark document and fragment history after going back.
- Keep missing same-document fragments harmless by not adding broken history entries.
- Document the unified navigation model in the Markdown support docs and visual inspection fixture.

## 0.1.3

Tester-visible relative Markdown navigation update.

- Open relative `.md` and `.markdown` document links inside Hushmark.
- Preserve fragments for linked Markdown documents, so links like `setup.md#install-hushmark` open the target document and scroll to the generated heading anchor.
- Added app-level Back navigation for linked Markdown documents, including Alt+Left handling and scroll restoration.
- Keep the navigation root constrained to the first opened document's folder; absolute local paths, `file://` links, links outside that root, and non-Markdown relative files are not opened.
- Added linked-document fixtures and backend path-validation tests for relative links, fragments, root escapes, absolute paths, unsupported schemes, unsupported extensions, and malformed links.

## 0.1.2

Tester-visible link handling and polish update.

- Show the installed executable version in setup Details when an update is available.
- Regenerated the Windows app icon from a checked-in SVG source.
- Open Markdown `http`, `https`, and `mailto` links in the system default app while keeping fragment links inside Hushmark.
- Disabled the internal WebView right-click menu inside Hushmark without changing Windows Explorer right-click integration.
- Verified generated heading anchors, table alignment, and local Markdown images against the visual inspection fixture for this tester build.

## 0.1.1

Tester-visible Markdown rendering update.

- Documented Hushmark's CommonMark-style Markdown support baseline and known limitations.
- Added Markdown feature fixtures for visual regression checks and manual reader QA.
- Added safe local Markdown image support for document-relative image paths.
- Preserved Markdown table alignment without allowing arbitrary inline styles through sanitization.
- Added generated heading anchors for Markdown headings and intra-document fragment links.
- Fixed placeholder replacement ordering so later heading, image, and table-alignment placeholders are not corrupted by earlier replacements.
- Established human-readable patch versioning for tester-visible builds.

## 0.1.0

Initial Hushmark reader release.

- Productized and renamed the app as Hushmark.
- Built a standalone Windows Tauri executable for reading Markdown files.
- Added per-user installation at `%LOCALAPPDATA%\Programs\Hushmark\Hushmark.exe`.
- Added Windows Open With integration for `.md` and `.markdown` files.
- Added a right-click Markdown integration entry: `Open with Hushmark`.
- Added a compact setup integration control panel.
- Added safe uninstall/remove-integration behavior that removes only Hushmark-created entries.
- Added selected reader improvements: branded empty state, calmer read errors, and conservative overflow guards for code, tables, and images.
- Added release size optimization for the executable.
- Kept Windows default-app assignment user-guided instead of writing protected `UserChoice` defaults.
