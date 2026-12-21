# Quality Review, December 2026

Findings from a review of 0.4.0 plus the unreleased image-alignment changes. Each was reproduced on 2026-12-22 with the Rust renderer, or with the frontend in headless Chromium. Windows and macOS code was only skimmed, and nothing was checked in WebKitGTK, WKWebView, or WebView2.

## 1. Browser tests do not apply the production Content Security Policy

Status: fixed. The browser tests now run the built frontend under the policy from `tauri.conf.json`, with tests for the policy itself, every KaTeX font, and diagram layout. Fonts are never inlined, so the font policy is unchanged. Diagrams are rendered a second time with their own scoped rules applied, and the policy now allows inline style attributes. Injected `<style>` elements stay blocked.

The browser tests load the frontend from the Vite development server without the policy in `src-tauri/tauri.conf.json`, and the CI launch check only counts diagrams and formulas. Two defects are hidden as a result:

- **Mermaid layout.** `style-src 'self'` blocks the `<style>` element and style attributes that Mermaid adds while measuring a diagram, so sizes are measured without the diagram's own styles. Flowchart arrows stop short of their nodes, and three of the five diagrams in the visual fixture change width, by up to 15%. Author font sizes (`classDef`, `style`) are ignored when nodes are sized.
- **KaTeX delimiters.** Vite inlines fonts under 4 KB as `data:` URLs. That is one font, `KaTeX_Size3`, and `default-src 'self'` blocks it, so delimiters such as `\biggl\{` fall back to normal size.

## 2. Text between leading rules can disappear

Status: fixed. Only key/value pairs, or nothing at all, count as front matter; anything else is rendered as Markdown.

A file that starts with `---`, followed by any text and another `---`, is treated as front matter whenever the text is valid YAML. Headings alone are YAML comments, so they are parsed as empty metadata and are not shown at all. Ordinary prose is a YAML string, so it collapses into one `Value` row without its formatting. This contradicts the rule in `docs/markdown-support.md` that no source content is hidden.

## 3. A stalled remote image blocks the document

Status: fixed. Embedded images are still decoded first, but remote images delay the document by at most half a second. A position reached through a link, Back, Forward, zoom, or layout change is held while late images arrive, until the reader scrolls.

The reader waits for every image to load and decode before it shows the document. When an image host accepts the request and never answers, the reader stays on "Opening Markdown file..." (still there after 20 seconds).

## 4. A UTF-8 byte order mark breaks the first line

Status: fixed. A leading mark is removed before front matter and Markdown are parsed.

The mark, which some Windows editors write, is kept as text. A first-line heading is shown as a literal `# Title`, and front matter is not recognized.

## 5. A heading named "App" collides with the page root

Status: fixed. The root element has a class instead of an id, so no heading id can match it, whatever slug rules are used.

Its generated id is `app`, the same as the reader's root element. The heading takes the root's `min-height: 100vh` and becomes a window tall, and links to `#app` go to the top of the document.

## 6. Authored anchors are removed

Status: fixed. Authored `id` and `name` values are kept with an `authored:` prefix, and fragment links look for a heading first and then for an authored anchor. A link to an empty anchor scrolls to the next visible element.

The sanitizer drops `id` and `name`, so the common `<a name="readme-top"></a>` target is lost and "back to top" links do nothing.

## 7. Local images with a query string do not load

Status: fixed. The path is tried as written, then without its query or fragment, under the same folder and file-type checks.

`image.png?raw=true`, a common GitHub form, is treated as a file name with an unsupported extension, and the image is blank.

## 8. Reading positions between paragraphs were imprecise

Status: fixed. Found while testing the fix for finding 3.

When the reading line fell in the gap between two blocks, the bookmark used the wrapper around the whole document instead of a nearby block. A layout change could then move the passage by a screen or more. The wrapper is no longer a bookmark candidate, so the nearest block is used.

## Second review

Gemini Neon reviewed each fix. It led to the scoped diagram rules, the unchanged font policy, the root element without an id, scrolling to empty anchors, protection of heading ids from malformed raw HTML, and a rewritten position hold.
