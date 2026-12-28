import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { SetupStatus } from "../src/types";

const FIXTURES = join(import.meta.dirname, "fixtures");

type Platform = "linux" | "windows" | "macos";

type OpenOptions = {
  doc?: string;
  /** Rendered HTML to serve as `doc` instead of an exported example; null for a missing file. */
  html?: string | (() => string | null | Promise<string | null>);
  /** False to start on Home and leave `doc` to be opened by the test. */
  openAtLaunch?: boolean;
  platform?: Platform;
  pendingOpenDocuments?: string[];
  setupStatus?: SetupStatus;
};

async function open(
  page: Page,
  { doc, html, openAtLaunch = true, platform = "linux", pendingOpenDocuments, setupStatus }: OpenOptions = {},
) {
  await page.exposeFunction("__readFixture", (name: string) => {
    if (html !== undefined && name === doc) {
      return typeof html === "function" ? html() : html;
    }
    const fixture = join(FIXTURES, `${name}.html`);
    return existsSync(fixture) ? readFileSync(fixture, "utf8") : null;
  });
  await page.addInitScript((pending) => {
    (window as unknown as { __initialPendingOpenDocuments?: string[] }).__initialPendingOpenDocuments =
      pending;
    (window as unknown as { __printCount: number }).__printCount = 0;
    window.print = () => {
      (window as unknown as { __printCount: number }).__printCount += 1;
    };
  }, pendingOpenDocuments ?? []);
  await page.addInitScript((status) => {
    (window as unknown as { __initialSetupStatus?: unknown }).__initialSetupStatus = status;
  }, setupStatus ?? null);
  await page.addInitScript({ path: join(import.meta.dirname, "harness.js") });

  const query = new URLSearchParams({ platform });
  if (doc && openAtLaunch) {
    query.set("doc", doc);
  }
  await page.goto(`/?${query}`);
  await expect(page.locator(".app > .document, .app > .home, .app > .state--error")).toBeVisible();
}

const article = (page: Page) => page.locator(".app > .document");
const home = (page: Page) => page.locator(".app > .home");

function mermaidBlock(source: string): string {
  const escaped = source.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
  return `<pre><code class="mermaid-source">${escaped}</code></pre>`;
}

function topOf(page: Page, selector: string): Promise<number> {
  return page.locator(selector).first().evaluate((element) => Math.round(element.getBoundingClientRect().top));
}

function zoomFactor(page: Page): Promise<string> {
  return page.evaluate(() =>
    document.documentElement.style.getPropertyValue("--document-zoom-factor"),
  );
}

function layout(page: Page): Promise<string | undefined> {
  return page.evaluate(() => document.documentElement.dataset.documentLayout);
}

function commands(page: Page, name: string): Promise<unknown[]> {
  return page.evaluate(
    (command) => (window as unknown as { __hushmark: { commands(name: string): unknown[] } }).__hushmark.commands(command),
    name,
  );
}

function emit(page: Page, event: string, payload: unknown): Promise<void> {
  return page.evaluate(
    ([name, value]) =>
      (window as unknown as { __hushmark: { emit(name: string, payload: unknown): void } }).__hushmark.emit(
        name as string,
        value,
      ),
    [event, payload] as const,
  );
}

/** Whether the element is at the top of the viewport, or as close as the page can scroll. */
function isScrolledTo(page: Page, selector: string): Promise<boolean> {
  return page.locator(selector).first().evaluate((element) => {
    const top = element.getBoundingClientRect().top;
    const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1;
    return Math.abs(top) < 2 || (atBottom && top > 0);
  });
}

// Reading positions are restored proportionally within the text, so engines
// that lay text out at fractional pixels land within a few pixels of the
// original position. A lost position moves by hundreds of pixels.
const POSITION_TOLERANCE = 4;

/**
 * Scrolls so the element sits near a fixed offset from the top of the
 * viewport, and returns its actual offset.
 */
async function scrollElementTo(page: Page, selector: string, offset: number): Promise<number> {
  await page.locator(selector).first().evaluate((element, top) => {
    window.scrollTo(0, element.getBoundingClientRect().top + window.scrollY - top);
  }, offset);
  await expect.poll(async () => Math.abs((await topOf(page, selector)) - offset)).toBeLessThanOrEqual(1);
  return topOf(page, selector);
}

async function expectElementNear(page: Page, selector: string, top: number): Promise<void> {
  await expect
    .poll(async () => Math.abs((await topOf(page, selector)) - top))
    .toBeLessThanOrEqual(POSITION_TOLERANCE);
}

test.describe("reader", () => {
  test("renders a document and names the window after it", async ({ page }) => {
    await open(page, { doc: "linked-doc.md" });

    await expect(article(page).locator("h1")).toHaveText("Linked Markdown document");
    await expect(page).toHaveTitle("linked-doc.md - Hushmark");
  });

  test("opens Home when started without a document", async ({ page }) => {
    await open(page);

    await expect(home(page)).toBeVisible();
    await expect(page).toHaveTitle("Hushmark");
  });

  test("follows linked documents and moves through Back and Forward", async ({ page }) => {
    await open(page, { doc: "linked-doc.md" });

    await page.getByRole("link", { name: "Open child document" }).click();
    await expect(page).toHaveTitle("child-doc.md - Hushmark");

    await page.getByRole("link", { name: "Go back to the linked document heading" }).click();
    await expect(page).toHaveTitle("linked-doc.md - Hushmark");
    await expect.poll(() => isScrolledTo(page, "#linked-fragment-target")).toBe(true);

    await page.keyboard.press("Alt+ArrowLeft");
    await expect(page).toHaveTitle("child-doc.md - Hushmark");
    await page.keyboard.press("Alt+ArrowLeft");
    await expect(page).toHaveTitle("linked-doc.md - Hushmark");

    // Back at the first entry stays put instead of leaving the reader.
    await page.keyboard.press("Alt+ArrowLeft");
    await expect(page).toHaveTitle("linked-doc.md - Hushmark");
    await expect(article(page).locator("h1")).toHaveText("Linked Markdown document");

    await page.keyboard.press("Alt+ArrowRight");
    await expect(page).toHaveTitle("child-doc.md - Hushmark");
  });

  test("jumps to same-document headings and returns with Back", async ({ page }) => {
    await open(page, { doc: "markdown-features.md" });
    await scrollElementTo(page, 'a[href="#tables"]', 200);
    const scrollBefore = await page.evaluate(() => Math.round(window.scrollY));

    await page.getByRole("link", { name: "Jump to table alignment" }).click();
    await expect.poll(() => isScrolledTo(page, "#tables")).toBe(true);

    await page.keyboard.press("Alt+ArrowLeft");
    await expect
      .poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - scrollBefore))
      .toBeLessThanOrEqual(POSITION_TOLERANCE);
  });

  test("jumps to anchors written in raw HTML", async ({ page }) => {
    const filler = "<p>Text</p>".repeat(40);
    await open(page, {
      doc: "anchors.md",
      html: [
        '<p><a href="#details">Details</a> <a href="#in-paragraph">Paragraph</a> <a href="#in-block">Block</a> <a href="#in-heading">Heading</a></p>',
        filler,
        '<div id="authored:details">Details</div>',
        filler,
        '<p dir="auto"><a name="authored:in-paragraph"></a></p><h2 id="first">First</h2>',
        filler,
        '<a name="authored:in-block">\n</a>\n<h2 id="second">Second</h2>',
        filler,
        '<h2 id="third"><a name="authored:in-heading"></a>Third</h2>',
        filler,
      ].join(""),
    });

    for (const [link, target] of [
      ["Details", '[id="authored:details"]'],
      ["Paragraph", "#first"],
      ["Block", "#second"],
      ["Heading", "#third"],
    ]) {
      await page.getByRole("link", { name: link }).click();
      // An empty anchor can sit a few pixels above its heading's own box.
      await expect.poll(async () => Math.abs(await topOf(page, target))).toBeLessThan(5);
      await page.keyboard.press("Alt+ArrowLeft");
      await expect(page.getByRole("link", { name: link })).toBeInViewport();
    }
  });

  test("treats a heading named App like any other", async ({ page }) => {
    await open(page, {
      doc: "app.md",
      html: `<p><a href="#app">Jump</a></p>${"<p>Text</p>".repeat(40)}<h2 id="app">App</h2>${"<p>Text</p>".repeat(40)}`,
    });
    expect(await article(page).locator("h2").evaluate((heading) => heading.getBoundingClientRect().height)).toBeLessThan(100);

    await page.getByRole("link", { name: "Jump" }).click();

    await expect.poll(() => isScrolledTo(page, "h2")).toBe(true);
  });

  test("shows a quiet message for a missing linked document", async ({ page }) => {
    await open(page, { doc: "linked-doc.md" });
    await page.locator(".document__content").evaluate((content) => {
      const link = document.createElement("a");
      link.href = "missing.md";
      link.textContent = "Missing document";
      content.append(link);
    });

    await page.getByRole("link", { name: "Missing document" }).click();

    await expect(page.locator(".document-message h2")).toHaveText("This linked file could not be opened.");
    await expect(page).toHaveTitle("linked-doc.md - Hushmark");
  });

  test("Home keeps the reading position for Back", async ({ page }) => {
    await open(page, { doc: "math-visual-inspection.md" });
    const start = await scrollElementTo(page, "#display-mathematics", 120);

    await page.keyboard.press("Control+h");
    await expect(home(page)).toBeVisible();
    await expect(home(page).locator(".home__shortcut")).not.toHaveCount(0);

    await page.keyboard.press("Alt+ArrowLeft");
    await expect(article(page)).toBeVisible();
    await expectElementNear(page, "#display-mathematics", start);
  });

  test("zoom and layout commands keep the reading position", async ({ page }) => {
    await open(page, { doc: "math-visual-inspection.md" });
    const start = await scrollElementTo(page, "#display-mathematics", 120);

    await page.keyboard.press("Control+=");
    await page.keyboard.press("Control+=");
    await expect.poll(() => zoomFactor(page)).toBe("1.2");

    await page.keyboard.press("Control+l");
    await expect.poll(() => layout(page)).toBe("full-width");

    await page.keyboard.press("Control+-");
    await expect.poll(() => zoomFactor(page)).toBe("1.1");

    await page.keyboard.press("Control+0");
    await expect.poll(() => zoomFactor(page)).toBe("1");
    await expect.poll(() => layout(page)).toBe("full-width");

    await page.keyboard.press("Control+l");
    await expect.poll(() => layout(page)).toBe("page");
    await expectElementNear(page, "#display-mathematics", start);
  });

  test("keeps the reading position when the reading line is between paragraphs", async ({ page }) => {
    const long = `<p>${"Some words that wrap differently. ".repeat(30)}</p>`;
    await page.setViewportSize({ width: 1600, height: 700 });
    await open(page, {
      doc: "gap.md",
      html: `${long.repeat(12)}<h2 id="here">Here</h2><p>Text</p>${"<p>Short</p>".repeat(60)}`,
    });
    // The line is 30% down the window; put it in the margin above the heading.
    const start = await scrollElementTo(page, "#here", 700 * 0.3 + 12);

    // The gap itself is kept, not rounded to the edge of a paragraph.
    await page.keyboard.press("Control+h");
    await expect(home(page)).toBeVisible();
    await page.keyboard.press("Alt+ArrowLeft");
    await expect(article(page)).toBeVisible();
    await expectElementNear(page, "#here", start);

    await page.keyboard.press("Control+l");

    await expect.poll(() => layout(page)).toBe("full-width");
    await expect.poll(async () => Math.abs((await topOf(page, "#here")) - start)).toBeLessThan(40);
  });

  test("Control and the mouse wheel zoom in steps", async ({ page }) => {
    await open(page, { doc: "math-visual-inspection.md" });
    await page.mouse.move(450, 350);

    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -120);
    await page.keyboard.up("Control");
    await expect.poll(() => zoomFactor(page)).toBe("1.1");

    await page.keyboard.down("Control");
    await page.mouse.wheel(0, 120);
    await page.keyboard.up("Control");
    await expect.poll(() => zoomFactor(page)).toBe("1");
  });

  test("zoom, layout, and print do nothing on Home", async ({ page }) => {
    await open(page);

    await page.keyboard.press("Control+=");
    await page.keyboard.press("Control+l");
    await page.keyboard.press("Control+p");

    expect(await zoomFactor(page)).toBe("1");
    expect(await layout(page)).toBe("page");
    expect(await page.evaluate(() => (window as unknown as { __printCount: number }).__printCount)).toBe(0);
  });

  test("prints an open document", async ({ page }) => {
    await open(page, { doc: "print-visual-inspection.md" });

    await page.keyboard.press("Control+p");

    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __printCount: number }).__printCount))
      .toBe(1);
  });

  test("opens a chosen document from the file picker", async ({ page }) => {
    await open(page);
    await page.evaluate(() => {
      (window as unknown as { __hushmark: { dialogResult: string } }).__hushmark.dialogResult =
        "/examples/linked-doc.md";
    });

    await page.keyboard.press("Control+o");

    await expect(page).toHaveTitle("linked-doc.md - Hushmark");
    expect(await commands(page, "plugin:dialog|open")).toHaveLength(1);
  });

  test("opens a dropped document", async ({ page }) => {
    await open(page);

    await emit(page, "tauri://drag-drop", {
      paths: ["/examples/linked-doc.md"],
      position: { x: 10, y: 10 },
    });

    await expect(page).toHaveTitle("linked-doc.md - Hushmark");
  });

  test("hands web and email links to the system and ignores unsupported links", async ({ page }) => {
    await open(page, { doc: "markdown-features.md" });

    await page.locator('a[href="https://example.com"]').click();
    await page.locator('a[href="mailto:reader@example.com"]').click();
    await page.locator('a[href^="ftp:"]').click();

    await expect
      .poll(() => commands(page, "open_external_link"))
      .toEqual([{ url: "https://example.com" }, { url: "mailto:reader@example.com" }]);
    await expect(page).toHaveTitle("markdown-features.md - Hushmark");
  });

  test("stays light when the system is dark", async ({ page }) => {
    await open(page, { doc: "example.md" });
    const colors = () =>
      article(page).evaluate((element) => [
        getComputedStyle(document.body).backgroundColor,
        getComputedStyle(element.querySelector("p")!).color,
      ]);
    const light = await colors();

    await page.emulateMedia({ colorScheme: "dark" });

    expect(await colors()).toEqual(light);
  });

  test("disables the WebView context menu", async ({ page }) => {
    await open(page, { doc: "linked-doc.md" });

    const prevented = await page.locator(".document p").first().evaluate((paragraph) => {
      const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      paragraph.dispatchEvent(event);
      return event.defaultPrevented;
    });

    expect(prevented).toBe(true);
  });
});

test.describe("rendering", () => {
  test("typesets mathematics and keeps invalid formulas readable", async ({ page }) => {
    await open(page, { doc: "math-visual-inspection.md" });

    await expect(article(page).locator(".katex")).not.toHaveCount(0);
    await expect(article(page)).toContainText("\\hushmarkUnsupported");
    await expect(article(page)).toContainText("$x + y");
  });

  test("applies the app's Content Security Policy", async ({ page }) => {
    await open(page);

    const blocked = await page.evaluate(async () => {
      const directives: string[] = [];
      document.addEventListener("securitypolicyviolation", (event) => {
        directives.push(event.effectiveDirective.replace(/-(elem|attr)$/, ""));
      });
      for (const [name, text] of [
        ["script", "window.__inlineScriptRan = true"],
        ["style", "body { color: red }"],
      ]) {
        const element = document.createElement(name);
        element.textContent = text;
        document.head.append(element);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
      return directives;
    });

    expect(blocked).toEqual(["script-src", "style-src"]);
  });

  test("loads every mathematics font that formulas use", async ({ page }) => {
    await open(page, { doc: "math-visual-inspection.md" });

    // Vite would inline the smallest font as a data: URL, which the policy blocks.
    const loaded = await page.evaluate(async () => {
      const faces = [...document.fonts].filter((face) => face.family.includes("KaTeX"));
      const results = await Promise.allSettled(faces.map((face) => face.load()));
      return faces.map((face, index) => `${face.family} ${results[index].status}`);
    });

    expect(loaded.length).toBeGreaterThan(10);
    expect(loaded.filter((face) => !face.endsWith("fulfilled"))).toEqual([]);
  });

  test("lays out diagrams with their own styles", async ({ page }) => {
    await open(page, { doc: "mermaid-visual-inspection.md" });

    // Each flowchart edge must reach the node it points to. Diagrams measured
    // without their styles leave a gap between the arrow and the node.
    const gap = await article(page)
      .locator(".mermaid-diagram img")
      .first()
      .evaluate((image: HTMLImageElement) => {
        const markup = decodeURIComponent(image.src.slice(image.src.indexOf(",") + 1));
        const host = document.createElement("div");
        host.innerHTML = markup;
        document.body.append(host);
        const node = [...host.querySelectorAll<SVGGElement>(".node")].find((candidate) =>
          candidate.textContent?.includes("Publish"),
        )!;
        const edge = [...host.querySelectorAll<SVGPathElement>(".edgePaths path")].at(-1)!;
        const end = edge.getPointAtLength(edge.getTotalLength()).matrixTransform(edge.getScreenCTM()!);
        const left = node.querySelector("rect")!.getBoundingClientRect().left;
        host.remove();
        return left - end.x;
      });

    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThan(8);
  });

  test("sizes nodes for author font sizes", async ({ page }) => {
    await open(page, {
      doc: "sizes.md",
      html: mermaidBlock("flowchart LR\n  A[Big label] --> B\n  style A font-size:32px"),
    });

    const { node, label } = await article(page)
      .locator(".mermaid-diagram img")
      .evaluate((image: HTMLImageElement) => {
        const svg = new DOMParser().parseFromString(
          decodeURIComponent(image.src.slice(image.src.indexOf(",") + 1)),
          "image/svg+xml",
        );
        // Measured on a canvas, which the page's policy does not affect.
        const canvas = document.createElement("canvas").getContext("2d")!;
        canvas.font = `32px ${getComputedStyle(document.documentElement).getPropertyValue("--font-ui")}`;
        return {
          node: Number(svg.querySelector(".node rect")!.getAttribute("width")),
          label: canvas.measureText("Big label").width,
        };
      });

    expect(label).toBeGreaterThan(100);
    expect(node).toBeGreaterThan(label);
  });

  // The markup of the diagrams in the open document.
  const diagramMarkup = (page: Page) =>
    article(page)
      .locator(".mermaid-diagram img")
      .evaluateAll((images) =>
        images.map((image) => {
          const { src } = image as HTMLImageElement;
          return decodeURIComponent(src.slice(src.indexOf(",") + 1));
        }),
      );

  test("keeps a diagram's locked settings and drops its scripts", async ({ page }) => {
    const config = (line: string) => `---\nconfig:\n  ${line}\n---\nflowchart LR\n  A --> B`;
    const manyEdges = Array.from({ length: 501 }, (_, i) => `  a${i} --> b${i}`).join("\n");
    await open(page, {
      doc: "hostile.md",
      html: [
        config("fontFamily: Injected"),
        config('themeCSS: ".node { fill: red }"'),
        `---\nconfig:\n  securityLevel: loose\n---\nflowchart LR\n  A --> B\n  click A "javascript:alert(1)"`,
        `flowchart LR\n  A["<script>alert(1)</script>"] --> B`,
        `---\nconfig:\n  maxEdges: 9999\n---\nflowchart LR\n${manyEdges}`,
      ]
        .map(mermaidBlock)
        .join(""),
    });

    const diagrams = await diagramMarkup(page);
    expect(diagrams).toHaveLength(4);
    expect(diagrams.join("")).not.toMatch(/Injected|<style|javascript:|<script/);
    await expect(article(page).locator("pre.mermaid-error")).toHaveCount(1);
  });

  test("typesets mathematics inside diagrams", async ({ page }) => {
    await open(page, {
      doc: "math.md",
      html: mermaidBlock('flowchart LR\n  A["$$\\sqrt{x^2+1}$$"] --> B'),
    });

    const [diagram] = await diagramMarkup(page);
    expect(diagram).toContain('role="math"');
    expect(diagram).not.toContain("$$");
  });

  test("no arrow runs through a group's title", async ({ page }) => {
    await open(page, {
      doc: "groups.md",
      html: mermaidBlock(
        "flowchart TB\n  subgraph S[Document source]\n    A[Front matter]\n    B[Markdown body]\n  end\n" +
          "  subgraph R[Hushmark reader]\n    P[Parse and sanitize] --> Q[Render document]\n  end\n  A --> P\n  B --> P",
      ),
    });

    const crossings = await page.evaluate((markup) => {
      const host = document.createElement("div");
      host.innerHTML = markup;
      document.body.append(host);
      const titles = [...host.querySelectorAll(".cluster-label")].map((title) => title.getBoundingClientRect());
      const points = [...host.querySelectorAll<SVGPathElement>(".edgePaths path")].flatMap((path) =>
        Array.from({ length: 101 }, (_, i) =>
          path.getPointAtLength((path.getTotalLength() * i) / 100).matrixTransform(path.getScreenCTM()!),
        ),
      );
      host.remove();
      return {
        titles: titles.length,
        points: points.length,
        inside: points.filter(({ x, y }) =>
          titles.some((box) => x > box.left && x < box.right && y > box.top && y < box.bottom),
        ).length,
      };
    }, (await diagramMarkup(page))[0]);

    expect(crossings.titles).toBe(2);
    expect(crossings.points).toBeGreaterThan(300);
    expect(crossings.inside).toBe(0);
  });

  for (const doc of ["mermaid", "math", "markdown"]) {
    test(`needs no exception from the security policy for ${doc}`, async ({ page }) => {
      await page.addInitScript(() => {
        const violations: string[] = [];
        (window as unknown as { __violations: string[] }).__violations = violations;
        document.addEventListener("securitypolicyviolation", (event) =>
          violations.push(`${event.violatedDirective} ${event.blockedURI}`),
        );
      });
      await open(page, { doc: `${doc}-visual-inspection.md` });

      expect(
        await page.evaluate(() => (window as unknown as { __violations: string[] }).__violations),
      ).toEqual([]);
    });
  }

  test("draws Mermaid diagrams as images and keeps invalid diagrams as code", async ({ page }) => {
    await open(page, { doc: "mermaid-visual-inspection.md" });

    const diagrams = article(page).locator('img[src^="data:image/svg+xml"]');
    await expect(diagrams).toHaveCount(5);
    for (const diagram of await diagrams.all()) {
      expect(await diagram.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    }
    await expect(article(page).locator("pre code").filter({ hasText: "Start -->" })).toHaveCount(1);
  });

  test("respects authored alignment on raw HTML blocks", async ({ page }) => {
    await open(page, { doc: "markdown-visual-inspection.md" });

    const content = article(page).locator(".document__content");
    // Distances from the column's edges to the block's rendered contents.
    const gaps = (locator: ReturnType<Page["locator"]>) =>
      locator.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const inner = range.getBoundingClientRect();
        const outer = element.closest(".document__content")!.getBoundingClientRect();
        return { left: inner.left - outer.left, right: outer.right - inner.right };
      });

    for (const centered of [
      content.locator("h3", { hasText: "Centered raw heading" }),
      content.locator("p", { hasText: "Centered raw paragraph" }),
      content.locator("p", { hasText: "Markdown inside a centered wrapper" }),
      content.locator("p", { has: page.getByAltText("Centered badge") }),
    ]) {
      const { left, right } = await gaps(centered);
      expect(left).toBeGreaterThan(20);
      expect(Math.abs(left - right)).toBeLessThanOrEqual(2);
    }

    for (const rightAligned of [
      content.locator("p", { hasText: "Right-aligned raw paragraph" }),
      content.locator("p", { has: page.getByAltText("Right-aligned badge") }),
    ]) {
      const { left, right } = await gaps(rightAligned);
      expect(left).toBeGreaterThan(20);
      expect(Math.abs(right)).toBeLessThanOrEqual(2);
    }

    const ordinary = await gaps(content.locator("p", { hasText: "Ordinary text after the aligned" }));
    expect(Math.abs(ordinary.left)).toBeLessThanOrEqual(2);
  });

  test("keeps images in line with their text", async ({ page }) => {
    await open(page, { doc: "markdown-visual-inspection.md" });

    const content = article(page).locator(".document__content");
    const left = (locator: ReturnType<Page["locator"]>) =>
      locator.evaluate((element) => element.getBoundingClientRect().left);

    const sentence = content.locator("p", { has: page.getByAltText("Badge inside a sentence") });
    const lines = await sentence.evaluate((paragraph) => {
      const middle = (node: Node) => {
        const range = document.createRange();
        range.selectNode(node);
        const rect = range.getBoundingClientRect();
        return (rect.top + rect.bottom) / 2;
      };
      return Array.from(paragraph.childNodes, middle);
    });
    expect(lines).toHaveLength(3);
    expect(Math.max(...lines) - Math.min(...lines)).toBeLessThan(10);
    expect(await sentence.evaluate((element) => getComputedStyle(element).textAlign)).toBe("start");

    const standalone = content.getByAltText("Standalone badge");
    expect(Math.abs((await left(standalone)) - (await left(content)))).toBeLessThanOrEqual(1);
  });

  test("lays out right-to-left blocks and keeps code left to right", async ({ page }) => {
    await open(page, { doc: "markdown-visual-inspection.md" });

    const content = article(page).locator(".document__content");
    const direction = (locator: ReturnType<Page["locator"]>) =>
      locator.evaluate((element) => getComputedStyle(element).direction);
    const rightEdge = (locator: ReturnType<Page["locator"]>) =>
      locator.evaluate((element) => Math.round(element.getBoundingClientRect().right));

    expect(await direction(content.locator("h3", { hasText: "כותרת בעברית" }))).toBe("rtl");
    expect(await direction(content.locator("p", { hasText: "English paragraph after Hebrew" }))).toBe("ltr");
    expect(await direction(content.locator('p[dir="rtl"]', { hasText: "Authored" }))).toBe("rtl");

    const paragraphWithCode = content.locator("p", { hasText: "npm run build" });
    expect(await direction(paragraphWithCode)).toBe("rtl");
    expect(await direction(paragraphWithCode.locator("code").first())).toBe("ltr");

    const quote = content.locator("blockquote", { hasText: "ציטוט בעברית" });
    expect(await quote.evaluate((element) => getComputedStyle(element).borderRightWidth)).toBe("4px");
    expect(await quote.evaluate((element) => getComputedStyle(element).borderLeftWidth)).toBe("0px");

    const table = content.locator("table", { hasText: "אלף" });
    expect(await direction(table)).toBe("rtl");
    expect(Math.abs((await rightEdge(table)) - (await rightEdge(content)))).toBeLessThanOrEqual(1);

    // An authored dir="rtl" wrapper wins over a list that starts with English.
    expect(await direction(content.locator("ul", { hasText: "Greedy decoding" }))).toBe("rtl");
  });

  test("embeds and decodes local images", async ({ page }) => {
    await open(page, { doc: "markdown-visual-inspection.md" });

    const localImages = article(page).locator('img[src^="data:image/"]');
    expect(await localImages.count()).toBeGreaterThan(3);
    for (const image of await localImages.all()) {
      expect(await image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
    }
  });
});

test.describe("reload", () => {
  const paragraphs = (name: string, count: number) =>
    Array.from({ length: count }, (_, index) => `<p>${name} ${index}</p>`).join("");
  const original = `<h1 id="t">Title</h1>${paragraphs("early", 40)}<h2 id="here">Here</h2>${paragraphs("late", 40)}`;
  const edited = original.replace("<p>early 3</p>", `<p>early 3</p>${paragraphs("added", 15)}`);

  /** Marks the shown file as written, as an editor saving it would. */
  const save = (page: Page, version: string) =>
    page.evaluate((value) => {
      (window as unknown as { __hushmark: { versions: Record<string, string> } }).__hushmark.versions[
        "/examples/edit.md"
      ] = value;
    }, version);

  async function openEditable(page: Page): Promise<(html: string | null) => void> {
    let html: string | null = original;
    await open(page, { doc: "edit.md", html: () => html });
    return (next) => {
      html = next;
    };
  }

  test("shows a changed file by itself and keeps the reader's place", async ({ page }) => {
    const write = await openEditable(page);
    const start = await scrollElementTo(page, "#here", 200);
    // Any frame without the document would be a visible flash.
    await page.evaluate(() => {
      const state = window as unknown as { __flashed: boolean };
      state.__flashed = false;
      new MutationObserver(() => {
        state.__flashed ||= !document.querySelector(".app > .document");
      }).observe(document.querySelector(".app")!, { childList: true });
    });

    write(edited);
    await save(page, "2");

    await expect(article(page)).toContainText("added 14");
    expect(Math.abs((await topOf(page, "#here")) - start)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => (window as unknown as { __flashed: boolean }).__flashed)).toBe(false);
  });

  test("stays at the start of a document that grows", async ({ page }) => {
    const write = await openEditable(page);

    write(`<h1>New title</h1>${original}`);
    await save(page, "2");

    await expect(article(page)).toContainText("New title");
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  test("F5 reads the file again and keeps place, history, and open sections", async ({ page }) => {
    const details = "<details><summary>More</summary><p>Hidden</p></details>";
    let html = original + details;
    await open(page, { doc: "edit.md", html: () => html });
    await page.locator("details").evaluate((element: HTMLDetailsElement) => {
      element.open = true;
    });
    const start = await scrollElementTo(page, "#here", 200);
    await page.keyboard.press("Control+h");
    await page.keyboard.press("Alt+ArrowLeft");
    await expectElementNear(page, "#here", start);
    await page.locator("details").evaluate((element: HTMLDetailsElement) => {
      element.open = true;
    });

    html = edited + details;
    await page.keyboard.press("F5");

    await expect(article(page)).toContainText("added 14");
    await expectElementNear(page, "#here", start);
    expect(await page.locator("details").evaluate((element: HTMLDetailsElement) => element.open)).toBe(true);
    await page.keyboard.press("Alt+ArrowRight");
    await expect(home(page)).toBeVisible();
    await page.keyboard.press("F5");
    await expect(home(page)).toBeVisible();
    expect(await commands(page, "load_initial_view")).toHaveLength(1);
  });

  test("follows an edited paragraph below a closed section", async ({ page }) => {
    const text = (passage: string, added: string) =>
      `<h1>Title</h1>${added}${paragraphs("early", 40)}<details><summary>More</summary><p>Hidden</p></details><p id="edited">${passage}</p>${paragraphs("late", 40)}`;
    let html = text("Before", "");
    await open(page, { doc: "edit.md", html: () => html });
    const start = await scrollElementTo(page, "#edited", 700 * 0.3 - 5);

    html = text("After", paragraphs("added", 15));
    await save(page, "2");

    await expect(article(page)).toContainText("After");
    await expectElementNear(page, "#edited", start);
  });

  test("keeps a section open when another is added above it", async ({ page }) => {
    const section = (name: string) => `<details><summary>${name}</summary><p>${name} text</p></details>`;
    let html = section("Appendix");
    await open(page, { doc: "edit.md", html: () => html });
    await page.locator("summary").click();

    html = section("Changelog") + section("Appendix");
    await page.keyboard.press("F5");

    await expect(page.locator("details")).toHaveCount(2);
    await expect(page.getByText("Appendix text")).toBeVisible();
    await expect(page.getByText("Changelog text")).toBeHidden();
  });

  test("reloads a scrolled document that has no text blocks", async ({ page }) => {
    let html = `<img alt="" width="10" height="3000">`;
    await open(page, { doc: "edit.md", html: () => html });
    await page.evaluate(() => window.scrollTo(0, 500));

    html += "<p>Added</p>";
    await page.keyboard.press("F5");

    await expect(article(page)).toContainText("Added");
    expect(await page.evaluate(() => window.scrollY)).toBe(500);
  });

  test("does not reopen a failed document over the one being opened", async ({ page }) => {
    let html: string | null = null;
    await open(page, { doc: "edit.md", html: () => html });
    // Stands in for the loading screen of another file that is slow to open.
    await page.evaluate(() => {
      document.querySelector(".state")!.className = "state state--loading";
    });

    html = original;
    await page.keyboard.press("F5");
    await page.waitForTimeout(300);

    expect(await commands(page, "reload_document")).toHaveLength(0);
    await expect(article(page)).toHaveCount(0);
  });

  test("a reload right after Back keeps the saved place", async ({ page }) => {
    const write = await openEditable(page);
    const start = await scrollElementTo(page, "#here", 200);
    await page.keyboard.press("Control+h");
    await expect(home(page)).toBeVisible();
    write(edited);
    // Reload in the same frame as the document returns, before its place does.
    await page.evaluate(() => {
      const observer = new MutationObserver(() => {
        if (document.querySelector(".app > .document")) {
          observer.disconnect();
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "F5" }));
        }
      });
      observer.observe(document.querySelector(".app")!, { childList: true });
    });
    await page.keyboard.press("Alt+ArrowLeft");

    await expect(article(page)).toContainText("added 14");
    await expectElementNear(page, "#here", start);
  });

  test("F5 keeps the document and says so when the file is gone", async ({ page }) => {
    const write = await openEditable(page);

    write(null);
    await page.keyboard.press("F5");

    await expect(page.locator(".document-message h2")).toHaveText("This file could not be reloaded.");
    await expect(article(page)).toContainText("early 3");
    await expect(page).toHaveTitle("edit.md - Hushmark");

    write(original);
    await page.keyboard.press("F5");
    await expect(page.locator(".document-message")).toHaveCount(0);
  });

  test("shows a missing file once it appears", async ({ page }) => {
    let html: string | null = null;
    await open(page, { doc: "edit.md", html: () => html });
    await expect(page.locator(".state--error")).toBeVisible();

    html = original;
    await save(page, "2");

    await expect(article(page)).toContainText("early 3");
    await expect(page).toHaveTitle("edit.md - Hushmark");
  });

  test("does not clear a selection the reader is making", async ({ page }) => {
    const write = await openEditable(page);
    await page.evaluate(() => {
      window.getSelection()!.selectAllChildren(document.querySelector("h1")!);
    });

    write(edited);
    await save(page, "2");
    await page.waitForTimeout(2000);
    expect(await page.evaluate(() => window.getSelection()!.toString())).toContain("Title");
    await expect(article(page)).not.toContainText("added 14");

    await page.evaluate(() => window.getSelection()!.removeAllRanges());
    await expect(article(page)).toContainText("added 14");
  });
});

test.describe("slow documents", () => {
  // Serves example documents, holding back `name` until the returned function is called.
  function holdBack(name: string) {
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { html: () => released.then(() => `<h1>Slow ${name}</h1>`), release };
  }

  const windowTitle = (page: Page) => page.evaluate(() => document.title);

  test("shows the window while the first document is being read", async ({ page }) => {
    const { html, release } = holdBack("first");
    const opened = open(page, { doc: "slow.md", html });

    await expect(page.getByText("Opening Markdown file...")).toBeVisible();
    await expect.poll(() => commands(page, "plugin:window|show").then((shown) => shown.length)).toBe(1);

    release();
    await opened;
    await expect(article(page)).toContainText("Slow first");
  });

  test("a document that arrives after the reader left for Home is dropped", async ({ page }) => {
    const { html, release } = holdBack("dropped");
    await open(page, { doc: "slow.md", html, openAtLaunch: false });
    await emit(page, "tauri://drag-drop", { paths: ["/examples/slow.md"], position: { x: 0, y: 0 } });
    await expect(page.locator(".state--loading")).toBeVisible();

    await page.keyboard.press("Control+h");
    await expect(home(page)).toBeVisible();
    release();
    await page.waitForTimeout(300);

    await expect(home(page)).toBeVisible();
    expect(await windowTitle(page)).toBe("Hushmark");
  });

  test("a dropped document replaces a first document that is still being read", async ({ page }) => {
    const { html, release } = holdBack("first");
    const opened = open(page, { doc: "slow.md", html });
    await expect(page.getByText("Opening Markdown file...")).toBeVisible();

    await emit(page, "tauri://drag-drop", { paths: ["/examples/example.md"], position: { x: 0, y: 0 } });
    await opened;
    release();
    await page.waitForTimeout(300);

    await expect(article(page)).not.toContainText("Slow first");
  });
});

test.describe("remote images", () => {
  const IMAGE_URL = "https://images.example/late.svg";
  const TALL_IMAGE = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="900"/>';
  const html = [
    '<p><a href="#target">Jump</a></p>',
    "<p>Text</p>".repeat(20),
    `<p><img src="${IMAGE_URL}" alt="Late image"></p>`,
    '<h2 id="target">Target</h2>',
    "<p>Text</p>".repeat(80),
  ].join("");

  /** Holds every request for the image until the returned function is called. */
  async function stallImage(page: Page): Promise<() => void> {
    let answer = () => {};
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await page.route(IMAGE_URL, async (route) => {
      await answered;
      await route.fulfill({ contentType: "image/svg+xml", body: TALL_IMAGE });
    });
    return () => answer();
  }

  const imageHeight = (page: Page) =>
    page.getByAltText("Late image").evaluate((image) => image.getBoundingClientRect().height);

  test("do not hold back the document when the server never answers", async ({ page }) => {
    await stallImage(page);
    await open(page, { doc: "remote.md", html });

    await expect(article(page).locator("h2")).toHaveText("Target");
  });

  test("keep a requested position when they arrive late", async ({ page }) => {
    const answer = await stallImage(page);
    await open(page, { doc: "remote.md", html });
    await page.getByRole("link", { name: "Jump" }).click();
    await expect.poll(() => isScrolledTo(page, "#target")).toBe(true);

    answer();

    await expect.poll(() => imageHeight(page)).toBe(900);
    await expect.poll(() => isScrolledTo(page, "#target")).toBe(true);
  });

  // The image sits inside the viewport, above the reading line. Browsers' own
  // scroll anchoring keeps the image still there and lets the text move.
  const PASSAGE_TOP = 120;

  async function returnToPassageBelowImage(page: Page): Promise<void> {
    await open(page, { doc: "remote.md", html });
    await scrollElementTo(page, "#target", PASSAGE_TOP);
    await page.keyboard.press("Control+h");
    await expect(home(page)).toBeVisible();
    await page.keyboard.press("Alt+ArrowLeft");
    await expect(article(page)).toBeVisible();
    await expectElementNear(page, "#target", PASSAGE_TOP);
  }

  test("keep the reading position after Back", async ({ page }) => {
    const answer = await stallImage(page);
    await returnToPassageBelowImage(page);

    answer();

    await expect.poll(() => imageHeight(page)).toBe(900);
    await expectElementNear(page, "#target", PASSAGE_TOP);
  });

  test("keep the reading position after a zoom", async ({ page }) => {
    const answer = await stallImage(page);
    await returnToPassageBelowImage(page);
    await page.keyboard.press("Control+=");
    await expect.poll(() => zoomFactor(page)).toBe("1.1");
    const top = await topOf(page, "#target");

    answer();

    await expect.poll(() => imageHeight(page)).toBeGreaterThan(900);
    await expectElementNear(page, "#target", top);
  });

  test("do not pull the reader back after scrolling away", async ({ page }) => {
    const answer = await stallImage(page);
    await open(page, { doc: "remote.md", html });
    await page.getByRole("link", { name: "Jump" }).click();
    await expect.poll(() => isScrolledTo(page, "#target")).toBe(true);
    await page.mouse.move(450, 350);
    await page.mouse.wheel(0, 300);
    await expect.poll(() => topOf(page, "#target")).toBeLessThan(-200);

    answer();

    await expect.poll(() => imageHeight(page)).toBe(900);
    await page.waitForTimeout(200);
    expect(Math.abs(await topOf(page, "#target"))).toBeGreaterThan(100);
  });
});

test.describe("macOS frontend", () => {
  test("Command shortcuts navigate, zoom, and switch layout", async ({ page }) => {
    await open(page, { doc: "linked-doc.md", platform: "macos" });
    await expect(page).toHaveTitle("linked-doc.md");

    await page.getByRole("link", { name: "Open child document" }).click();
    await expect(page).toHaveTitle("child-doc.md");
    await page.keyboard.press("Meta+[");
    await expect(page).toHaveTitle("linked-doc.md");
    await page.keyboard.press("Meta+]");
    await expect(page).toHaveTitle("child-doc.md");

    await page.keyboard.press("Meta+=");
    await expect.poll(() => zoomFactor(page)).toBe("1.1");
    await page.keyboard.press("Meta+l");
    await expect.poll(() => layout(page)).toBe("full-width");

    await page.keyboard.press("Shift+Meta+h");
    await expect(home(page)).toBeVisible();
  });

  test("native menu commands drive the reader and receive its state", async ({ page }) => {
    await open(page, { doc: "linked-doc.md", platform: "macos" });

    await emit(page, "hushmark://macos-menu", "macos-reload");
    await expect.poll(() => commands(page, "reload_document")).toHaveLength(1);
    await emit(page, "hushmark://macos-menu", "macos-zoom-in");
    await expect.poll(() => zoomFactor(page)).toBe("1.1");
    await emit(page, "hushmark://macos-menu", "macos-full-width");
    await expect.poll(() => layout(page)).toBe("full-width");
    await emit(page, "hushmark://macos-menu", "macos-actual-size");
    await expect.poll(() => zoomFactor(page)).toBe("1");

    await page.getByRole("link", { name: "Open child document" }).click();
    await expect(page).toHaveTitle("child-doc.md");
    await expect
      .poll(async () => (await commands(page, "update_macos_menu_state")).at(-1))
      .toMatchObject({ state: { canGoBack: true, canGoForward: false, hasDocument: true, layout: "full-width" } });

    await emit(page, "hushmark://macos-menu", "macos-back");
    await expect(page).toHaveTitle("linked-doc.md");
    await emit(page, "hushmark://macos-menu", "macos-help");
    await expect(home(page)).toBeVisible();
  });

  test("opens Finder documents at launch and while running", async ({ page }) => {
    await open(page, { platform: "macos", pendingOpenDocuments: ["/examples/linked-doc.md"] });
    await expect(page).toHaveTitle("linked-doc.md");

    await emit(page, "hushmark://macos-open-document", "/examples/nested/child-doc.md");
    await expect(page).toHaveTitle("child-doc.md");
  });

  test("prints through the native print command", async ({ page }) => {
    await open(page, { doc: "print-visual-inspection.md", platform: "macos" });

    await page.keyboard.press("Meta+p");

    await expect.poll(() => commands(page, "print_macos_document")).toHaveLength(1);
    expect(await page.evaluate(() => (window as unknown as { __printCount: number }).__printCount)).toBe(0);
  });
});

test.describe("printing", () => {
  // The width between the print margins of an A4 page.
  const PAGE_WIDTH = 673;

  async function printLayout(page: Page, doc: string) {
    await page.setViewportSize({ width: PAGE_WIDTH, height: 1000 });
    await open(page, { doc });
    await page.emulateMedia({ media: "print" });
  }

  for (const doc of [
    "print-visual-inspection.md",
    "math-visual-inspection.md",
    "mermaid-visual-inspection.md",
    "markdown-visual-inspection.md",
  ]) {
    test(`keeps ${doc} within the page`, async ({ page }) => {
      await printLayout(page, doc);

      const tooWide = await article(page).evaluate((element, width) => {
        const blocks = element.querySelectorAll("p, pre, table, td, th, img, blockquote, h1, h2, h3");
        return Array.from(blocks)
          .filter((block) => block.getBoundingClientRect().right > width + 1)
          .map((block) => `${block.tagName}: ${block.textContent?.slice(0, 60)}`);
      }, PAGE_WIDTH);
      expect(tooWide).toEqual([]);
    });
  }

  test("breaks only long words in tables", async ({ page }) => {
    await printLayout(page, "print-visual-inspection.md");

    const lineCount = (text: string) =>
      article(page)
        .locator("td", { hasText: new RegExp(`^${text}$`) })
        .evaluate((cell) => {
          const range = document.createRange();
          range.selectNodeContents(cell);
          return new Set(Array.from(range.getClientRects(), ({ top }) => Math.round(top))).size;
        });
    expect(await lineCount("Images")).toBe(1);
    expect(await lineCount("Prose")).toBe(1);
  });

  test("wraps long code instead of cutting it off", async ({ page }) => {
    await printLayout(page, "print-visual-inspection.md");

    const cutOff = await article(page)
      .locator("pre")
      .evaluateAll((blocks) => blocks.filter((block) => block.scrollWidth > block.clientWidth + 1).length);
    expect(cutOff).toBe(0);
  });

  test("has the same size at any zoom and layout", async ({ page }) => {
    await printLayout(page, "math-visual-inspection.md");
    const measure = () =>
      article(page).evaluate((element) => {
        const { width, height } = element.getBoundingClientRect();
        return [Math.round(width), Math.round(height)];
      });
    const before = await measure();

    await page.keyboard.press("Control+=");
    await page.keyboard.press("Control+=");
    await page.keyboard.press("Control+l");
    expect(await zoomFactor(page)).toBe("1.2");
    expect(await layout(page)).toBe("full-width");

    expect(await measure()).toEqual(before);
  });

  test("leaves out Home", async ({ page }) => {
    await open(page);
    await page.emulateMedia({ media: "print" });

    await expect(home(page)).toBeHidden();
  });
});

test.describe("Windows setup", () => {
  const FRESH: SetupStatus = {
    appName: "Hushmark",
    version: "1.2.0",
    installedVersion: null,
    installed: false,
    runningInstalledCopy: false,
    installedMatchesCurrent: false,
    installAction: "install",
    hasRegisteredIntegration: false,
    fileHandlersRegistered: false,
    contextMenuRegistered: false,
    message: null,
  };
  const INSTALLED: SetupStatus = {
    ...FRESH,
    installed: true,
    installedMatchesCurrent: true,
    installAction: "current",
  };

  const setup = (page: Page) => page.locator(".app > .setup");
  const row = (page: Page, label: string) => setup(page).locator(".integration-row", { hasText: label });

  function onSetupCommand(page: Page, command: string, result: Partial<SetupStatus> | string): Promise<void> {
    return page.evaluate(
      ([name, value]) => {
        (window as unknown as { __hushmark: { setupResults: Record<string, unknown> } }).__hushmark.setupResults[
          name as string
        ] = value;
      },
      [command, result] as const,
    );
  }

  async function openSetup(page: Page, setupStatus: SetupStatus, action: string) {
    await open(page, { platform: "windows", setupStatus });
    await home(page).getByRole("button", { name: action, exact: true }).click();
    await expect(setup(page)).toBeVisible();
  }

  test("is not offered on other platforms", async ({ page }) => {
    await open(page);

    await expect(home(page).getByRole("button")).toHaveCount(0);
  });

  for (const [installAction, homeAction, label] of [
    ["install", "Install", "Install Hushmark"],
    ["current", "Setup", "Installed copy"],
    ["update", "Update", "Update Hushmark"],
    ["downgrade", "Downgrade", "Downgrade Hushmark"],
    ["reinstall", "Reinstall", "Reinstall Hushmark"],
  ] as const) {
    test(`names the ${installAction} action on Home and in Setup`, async ({ page }) => {
      const installed = installAction !== "install";
      await openSetup(
        page,
        {
          ...FRESH,
          installAction,
          installed,
          installedMatchesCurrent: installAction === "current",
          installedVersion: installed && installAction !== "current" ? "1.1.0" : null,
        },
        homeAction,
      );

      await expect(row(page, label)).toBeVisible();
      await expect(setup(page).getByRole("button", { name: "Remove installed copy" })).toHaveCount(
        installed && installAction !== "current" ? 1 : 0,
      );
    });
  }

  test("Back and Ctrl+H return to Home", async ({ page }) => {
    await openSetup(page, FRESH, "Install");
    await setup(page).getByRole("button", { name: "Back" }).click();
    await expect(home(page)).toBeVisible();

    await home(page).getByRole("button", { name: "Install" }).click();
    await expect(setup(page)).toBeVisible();
    await page.keyboard.press("Control+h");
    await expect(home(page)).toBeVisible();
  });

  test("shows the state that each action leaves", async ({ page }) => {
    await openSetup(page, FRESH, "Install");
    await onSetupCommand(page, "toggle_open_with_support", {
      ...INSTALLED,
      fileHandlersRegistered: true,
      message: { kind: "success", text: "Hushmark was installed and Open With support was added.", details: null },
    });

    await expect(row(page, "Show Hushmark in Open With")).toHaveAttribute("aria-pressed", "false");
    await row(page, "Show Hushmark in Open With").click();

    await expect(row(page, "Show Hushmark in Open With")).toHaveAttribute("aria-pressed", "true");
    await expect(row(page, "Installed copy")).toHaveAttribute("aria-pressed", "true");
    await expect(setup(page)).toContainText("Open With support was added.");
    expect(await commands(page, "toggle_open_with_support")).toHaveLength(1);
  });

  test("keeps the previous state and explains a failed action", async ({ page }) => {
    await openSetup(page, FRESH, "Install");
    await onSetupCommand(page, "toggle_install", "Access is denied.");

    await row(page, "Install Hushmark").click();

    await expect(setup(page)).toContainText("That change could not be completed.");
    await expect(setup(page)).toContainText("Access is denied.");
    await expect(row(page, "Install Hushmark")).toHaveAttribute("aria-pressed", "false");
  });

  test("asks before the running installed copy removes itself", async ({ page }) => {
    await openSetup(page, { ...INSTALLED, runningInstalledCopy: true }, "Setup");

    await row(page, "Installed copy").click();
    await expect(setup(page).getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(setup(page).getByRole("button", { name: "Uninstall" })).toHaveCount(0);

    await row(page, "Installed copy").click();
    await setup(page).getByRole("button", { name: "Cancel" }).click();
    expect(await commands(page, "toggle_install")).toHaveLength(0);

    await onSetupCommand(page, "toggle_install", FRESH);
    await row(page, "Installed copy").click();
    await setup(page).getByRole("button", { name: "Uninstall" }).click();
    await expect(row(page, "Install Hushmark")).toBeVisible();
    expect(await commands(page, "toggle_install")).toHaveLength(1);
  });

  test("printing does nothing", async ({ page }) => {
    await openSetup(page, FRESH, "Install");
    await page.keyboard.press("Control+p");

    expect(await page.evaluate(() => (window as unknown as { __printCount: number }).__printCount)).toBe(0);
  });
});
