# Hushmark Document View

Hushmark has two process-wide document presentation values: `layout` and `zoom`. They apply to every open document for the current launch and are independent of navigation entries.

Page is the default layout. At 100%, it keeps the established 712px text measure, equivalent to the previous 760px page width after its two 24px side insets. Zoom scales that logical page measure and all of its contents together, including text, images, and document spacing. The viewport constrains the scaled page when it cannot fit.

Full Width uses the available window width with a stable reading inset and no artificial measure cap. Its contents receive the same uniform scale as Page but may reflow into a different logical width. At Hushmark's default 900px window width and 100% zoom, Page and Full Width have identical text edges. In a wider window or at a lower zoom, Page may accumulate more surrounding whitespace while Full Width retains its reading inset. When a scaled Page cannot fit, both layouts reduce their side margins by the same amount, down to 24px.

Zoom ranges from 50% to 200% in 10 percentage-point steps. On Windows and Linux, use Ctrl++ or Ctrl+= to zoom in, Ctrl+- to zoom out, Ctrl+0 to reset, Ctrl+MouseWheel to zoom, and Ctrl+L to toggle Page and Full Width. On macOS, use the corresponding Command shortcuts, including Command-L for the layout toggle; Page and Full Width are also direct native View-menu choices. These commands are intercepted outside documents so the WebView does not accidentally zoom Home or Windows Setup.

## Reading Position

Each document navigation entry stores a semantic rendered position rather than an absolute pixel offset. Hushmark captures a stable structural element near the reading line, the fractional position within that element, and the reading line's viewport fraction. A document-height progress ratio is retained as a fallback. The same bookmark is restored after zoom, layout changes, and Back/Forward re-rendering.

This deliberately uses the sanitized rendered DOM rather than parser or source offsets. Navigation entries already retain their rendered document snapshot, so structural order and generated heading IDs are stable for the lifetime of an entry.

## Reload

Hushmark reloads the shown document by itself when its file changes, within about two seconds. F5 or Ctrl+R, and Command-R on macOS, reload it at once. With a keyboard that has no Latin letters, such as Hebrew, letter shortcuts go by the key's position. The reload keys are handled in every view, because the WebView's own reload would restart the frontend and lose the open document and its history.

- The new contents replace the old in one step, without a loading screen, and the Back/Forward history is unchanged. If the rendered contents are the same, nothing is replaced.
- The block at the reading line stays at the same height in the window. It is found by comparing the blocks before and after, so text added or removed elsewhere does not move it. When that block itself was edited, its closest unchanged neighbor is used. A document shown from its start stays at its start.
- Sections opened or closed by the reader stay that way.
- An automatic reload waits while the window is hidden, and for up to 30 seconds while text is selected.
- A file that is still being written is reloaded once two checks agree, or after about a second of continuous writing.
- If the file disappears or cannot be read, the document stays as it is. Only a requested reload shows a message. A document that could not be opened appears once its file can be read.

`src/documentWatch.ts` compares the file's modification time and size once a second instead of using file-system events. This also covers editors that save by replacing the file, network folders, and changes made while another document was shown. Only the document's own file is watched, not its images.

## Launch Default And Print

Layout and zoom are intentionally volatile. Every Hushmark launch starts in Page at 100% so documents return to the paper-like default; the current values remain shared across documents only while that process is running.

Print uses its existing dedicated stylesheet. It ignores screen layout and screen zoom, removes the screen width constraint, and restores stable print font sizes.
