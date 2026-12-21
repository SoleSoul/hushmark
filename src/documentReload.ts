import { readingAnchors } from "./documentView";

const BLOCK_SELECTOR =
  "h1, h2, h3, h4, h5, h6, p, li, pre, tr, dt, dd, hr, blockquote, summary, figure, div";
const READING_LINE_FRACTION = 0.3;

export type BlockMatch = { before: number; after: number };

// Finds the block to keep in place when a document's blocks change: the one at
// `index` when it still exists, or else the closest one that does.
export function matchBlock(
  before: readonly string[],
  after: readonly string[],
  index: number,
): BlockMatch | null {
  if (before.length === 0 || after.length === 0) {
    return null;
  }

  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before[start] === after[start]) {
    start += 1;
  }
  let end = 0;
  while (
    end < shorter - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) {
    end += 1;
  }

  const beforeEnd = before.length - end;
  const afterEnd = after.length - end;
  if (index < start) {
    return { before: index, after: index };
  }
  if (index >= beforeEnd) {
    return { before: index, after: index - beforeEnd + afterEnd };
  }

  const positions = new Map<string, number[]>();
  for (let position = start; position < afterEnd; position += 1) {
    const found = positions.get(after[position]);
    if (found) {
      found.push(position);
    } else {
      positions.set(after[position], [position]);
    }
  }
  for (let distance = 0; distance < beforeEnd - start; distance += 1) {
    for (const candidate of new Set([index - distance, index + distance])) {
      const found =
        candidate >= start && candidate < beforeEnd
          ? positions.get(before[candidate])
          : undefined;
      if (found) {
        const closest = found.reduce((best, position) =>
          Math.abs(position - candidate) < Math.abs(best - candidate) ? position : best,
        );
        return { before: candidate, after: closest };
      }
    }
  }

  if (start > 0) {
    return { before: start - 1, after: start - 1 };
  }
  return end > 0 ? { before: beforeEnd, after: afterEnd } : null;
}

// Call while `outgoing` is on screen. The returned function, called once
// `incoming` has replaced it, puts the same passage back at the same height.
export function keepPlace(outgoing: HTMLElement, incoming: HTMLElement): () => void {
  if (window.scrollY <= 1) {
    return () => window.scrollTo(0, 0);
  }

  const before = blocks(outgoing);
  const after = blocks(incoming);
  const match = matchBlock(before.map(signature), after.map(signature), blockAtReadingLine(before));
  if (!match) {
    const { scrollY } = window;
    return () => window.scrollTo(0, scrollY);
  }

  const top = before[match.before].getBoundingClientRect().top;
  const block = after[match.after];
  return () => window.scrollTo(0, window.scrollY + block.getBoundingClientRect().top - top);
}

// Keeps sections the reader opened or closed the way they left them.
export function keepOpenDetails(outgoing: HTMLElement, incoming: HTMLElement): void {
  const before = Array.from(outgoing.querySelectorAll("details"));
  for (const details of incoming.querySelectorAll("details")) {
    const index = before.findIndex(
      (previous) => summaryText(previous) === summaryText(details),
    );
    if (index >= 0) {
      details.open = before[index].open;
      before.splice(index, 1);
    }
  }
}

function summaryText(details: HTMLDetailsElement): string {
  return details.querySelector("summary")?.textContent ?? "";
}

// The innermost blocks, so a change inside a list or quote affects only the
// lines that changed. Text in a closed section has no place on screen.
function blocks(article: HTMLElement): HTMLElement[] {
  return readingAnchors(article, BLOCK_SELECTOR).filter(
    (block) => !block.querySelector(BLOCK_SELECTOR) && !isInClosedSection(block),
  );
}

function isInClosedSection(block: HTMLElement): boolean {
  const summary = block.closest("summary");
  const container = summary ? summary.parentElement?.parentElement : block;
  return Boolean(container?.closest("details:not([open])"));
}

function signature(block: HTMLElement): string {
  return `${block.tagName} ${block.textContent}`;
}

function blockAtReadingLine(candidates: HTMLElement[]): number {
  const line = window.innerHeight * READING_LINE_FRACTION;
  let nearest = 0;
  let nearestDistance = Number.POSITIVE_INFINITY;
  candidates.forEach((block, index) => {
    const { top, bottom, height } = block.getBoundingClientRect();
    const distance = Math.max(top - line, line - bottom, 0);
    if (height > 0 && distance < nearestDistance) {
      nearest = index;
      nearestDistance = distance;
    }
  });
  return nearest;
}
