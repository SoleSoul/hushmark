import { restoreDocumentReadingPosition } from "./documentView";
import { scrollToFragment } from "./links";
import { renderMath } from "./math";
import { renderMermaid } from "./mermaid";
import type { DocumentReadingPosition } from "./types";

// How long the reader waits for remote images before showing the document
// without them, so a server that never answers cannot hold it back.
const REMOTE_IMAGE_WAIT_MS = 500;

// Longer than ordinary words, so only paths, identifiers, and the like count.
const LONG_WORD = /\S{25}/;

export type DocumentPositionRequest = {
  fragment?: string | null;
  readingPosition?: DocumentReadingPosition | null;
  scrollY?: number | null;
};

export type PreparedDocument = {
  article: HTMLElement;
  // Settles once diagrams and embedded images are ready and remote images have
  // had a moment to load, or null when nothing is pending.
  ready: Promise<void> | null;
};

// Builds the off-screen article for already sanitized HTML and starts the
// asynchronous preparation that must finish before it is displayed.
export function prepareDocumentArticle(safeHtml: string): PreparedDocument {
  const article = document.createElement("article");
  article.className = "document";
  const content = document.createElement("div");
  content.className = "document__content";

  // The HTML is rendered and sanitized by Rust before it reaches the UI.
  content.innerHTML = safeHtml;
  markLongTableWords(content);
  renderMath(content);
  article.append(content);

  const preparations = [renderMermaid(content), decodeImages(content)].filter(
    (preparation): preparation is Promise<void> => preparation !== null,
  );

  return {
    article,
    ready:
      preparations.length === 0
        ? null
        : Promise.all(preparations).then(() => undefined),
  };
}

// Lets print styles break long words in tables that would not fit the page,
// without also breaking the short words of narrow columns.
function markLongTableWords(content: HTMLElement): void {
  for (const cell of content.querySelectorAll("td, th")) {
    if (LONG_WORD.test(cell.textContent ?? "")) {
      cell.classList.add("has-long-word");
    }
  }
}

export function restoreRequestedDocumentPosition(
  article: HTMLElement,
  request: DocumentPositionRequest,
): void {
  const { readingPosition, fragment, scrollY } = request;
  if (readingPosition || fragment) {
    window.requestAnimationFrame(() => {
      if (readingPosition) {
        restoreAndHoldPosition(article, () =>
          restoreDocumentReadingPosition(article, readingPosition),
        );
      } else if (fragment) {
        restoreAndHoldPosition(article, () =>
          scrollToFragment(article, fragment),
        );
      }
    });
  } else if (scrollY !== undefined && scrollY !== null) {
    restoreScrollAfterRender(scrollY, article);
  }
}

export function restoreScrollAfterRender(
  scrollY: number,
  renderedView?: HTMLElement,
): void {
  window.requestAnimationFrame(() => {
    if (!renderedView || renderedView.isConnected) {
      window.scrollTo(0, scrollY);
    }
  });
}

function decodeImages(root: ParentNode): Promise<void> | null {
  const images = Array.from(root.querySelectorAll<HTMLImageElement>("img"));
  if (images.length === 0) {
    return null;
  }

  const isEmbedded = (image: HTMLImageElement): boolean =>
    image.src.startsWith("data:");
  const decoded = (group: HTMLImageElement[]): Promise<unknown> =>
    Promise.allSettled(group.map((image) => image.decode()));

  return Promise.all([
    decoded(images.filter(isEmbedded)),
    Promise.race([
      decoded(images.filter((image) => !isEmbedded(image))),
      new Promise((resolve) => setTimeout(resolve, REMOTE_IMAGE_WAIT_MS)),
    ]),
  ]).then(() => undefined);
}

let releaseHeldPosition = (): void => undefined;

// Restores a position, and restores it again whenever a remote image that is
// still loading changes the layout, until the reader scrolls away from it.
export function restoreAndHoldPosition(
  article: HTMLElement,
  restore: () => void,
): void {
  if (!article.isConnected) {
    return;
  }

  releaseHeldPosition();
  restore();

  const pending = new Set(
    Array.from(article.querySelectorAll("img")).filter((image) => !image.complete),
  );
  if (pending.size === 0) {
    return;
  }

  const root = document.documentElement;
  const listeners = new AbortController();
  const { signal } = listeners;
  let heldScrollY = window.scrollY;

  // Only `update` scrolls while the position is held, because the browser's own
  // adjustment is off. Any other offset is the reader's, unless the document
  // became shorter and the browser had to move up to its new end.
  const readerScrolled = (): boolean => {
    const end = root.scrollHeight - window.innerHeight;
    const movedToEnd = window.scrollY < heldScrollY && window.scrollY >= end - 1;
    return window.scrollY !== heldScrollY && !movedToEnd;
  };
  const update = (): void => {
    if (!article.isConnected || readerScrolled()) {
      releaseHeldPosition();
      return;
    }
    restore();
    heldScrollY = window.scrollY;
  };
  // Sees an image take up space before it has finished loading, and the article
  // leaving the page. It runs after scroll events and before painting.
  const resizes = new ResizeObserver(update);

  releaseHeldPosition = () => {
    listeners.abort();
    resizes.disconnect();
    root.style.removeProperty("overflow-anchor");
    releaseHeldPosition = () => undefined;
  };

  root.style.setProperty("overflow-anchor", "none");
  resizes.observe(article);
  window.addEventListener(
    "scroll",
    () => {
      if (readerScrolled()) {
        releaseHeldPosition();
      }
    },
    { signal },
  );
  for (const image of pending) {
    const settle = (): void => {
      update();
      pending.delete(image);
      if (pending.size === 0) {
        releaseHeldPosition();
      }
    };
    image.addEventListener("load", settle, { signal });
    image.addEventListener("error", settle, { signal });
  }
}
