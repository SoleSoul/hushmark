# Hushmark Printing

Hushmark prints the currently open document through the WebView's native print dialog. Press Ctrl+P on Windows and Linux or Command-P on macOS while a document is open. Printing is unavailable from Home, error, and Windows setup views. While Mermaid diagrams are being prepared, printing is briefly disabled so the native print dialog cannot capture an incomplete document.

The print stylesheet removes the screen reading-column limit and padding, resets screen zoom-dependent font variables, uses a white page with dark text and a stable 11pt body size, and keeps non-document UI out of the output. Page and Full Width screen layout do not change print measure. Long code lines wrap instead of scrolling. Tables fit the printable width and allow cell content to wrap. Typeset mathematics and Mermaid diagrams retain sharp output within the printable width. Display mathematics and diagrams avoid splitting where practical. Headings avoid breaks immediately after them, while images, code blocks, tables, table rows, and blockquotes avoid splitting where the print engine can honor that request.

Hushmark does not provide custom printer controls, silent printing, or a separate PDF-export path. Printer selection, page size, browser-generated headers and footers, and PDF output are controlled by the native print dialog.

Allowing a break anywhere in every table cell would split short words in narrow columns, and not allowing it lets one long path or identifier shrink the whole printout. Hushmark therefore marks the cells that contain a very long word, and only those may break inside words.

## Tests

The browser tests check the print layout of the visual-inspection examples at the width of an A4 page: nothing is wider than the page, long code wraps, only long words break in tables, the size does not depend on zoom or layout, and Home and Setup are not printed. On macOS the native tests open and close the real print sheet. The pages that WebView2 and WebKit finally produce are not tested; `examples/print-visual-inspection.md` is there to look at when print styles change.
