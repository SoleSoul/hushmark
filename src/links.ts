import type { LinkAction } from "./types";

export function classifyDocumentLink(href: string | null): LinkAction {
  const value = href?.trim();
  if (!value) {
    return { kind: "unsupported" };
  }

  if (value.startsWith("#")) {
    return { kind: "internal", fragment: value };
  }

  const schemeMatch = /^([a-z][a-z0-9+.-]*):/i.exec(value);
  const scheme = schemeMatch?.[1]?.toLowerCase();

  if (
    (scheme === "http" || scheme === "https") &&
    /^https?:\/\/[^/?#].+/i.test(value)
  ) {
    return { kind: "external", url: value };
  }

  if (scheme === "mailto" && value.length > "mailto:".length) {
    return { kind: "external", url: value };
  }

  if (!scheme && isRelativeMarkdownHref(value)) {
    return { kind: "document", href: value };
  }

  return { kind: "unsupported" };
}

export function isRelativeMarkdownHref(href: string): boolean {
  const [pathPart] = href.split("#", 1);
  if (!pathPart || pathPart.startsWith("/") || pathPart.startsWith("\\")) {
    return false;
  }

  try {
    const decodedPath = decodeURIComponent(pathPart);
    return (
      decodedPath.length > 0 &&
      !decodedPath.startsWith("/") &&
      !decodedPath.startsWith("\\") &&
      !/[\u0000-\u001f\u007f]/.test(decodedPath) &&
      /\.(md|markdown)$/i.test(decodedPath)
    );
  } catch {
    return false;
  }
}

export function fragmentIdCandidates(fragment: string): string[] {
  const cleanFragment = fragment.startsWith("#") ? fragment.slice(1) : fragment;
  const candidates = [cleanFragment];

  try {
    const decoded = decodeURIComponent(cleanFragment);
    if (!candidates.includes(decoded)) {
      candidates.unshift(decoded);
    }
  } catch {
    // Use the original fragment when percent-decoding fails.
  }

  return candidates.filter((candidate) => candidate.length > 0);
}

// The renderer adds this to authored `id` and `name` attributes, which keeps
// them apart from generated heading ids.
const AUTHORED_ANCHOR_PREFIX = "authored:";

// Finds a heading, or else an anchor written in the document's raw HTML.
export function findFragmentTarget(fragment: string): HTMLElement | null {
  for (const id of fragmentIdCandidates(fragment)) {
    const authoredId = `${AUTHORED_ANCHOR_PREFIX}${id}`;
    // Generated heading ids never contain a colon; authored ones always do.
    const heading = id.includes(":") ? null : document.getElementById(id);
    const target =
      heading ??
      document.getElementById(authoredId) ??
      document.getElementsByName(authoredId)[0];
    if (target) {
      return target;
    }
  }

  return null;
}

// Scrolls to a fragment's target. An empty anchor such as `<a name="top"></a>`
// may have no box to scroll to, so the heading, paragraph, or list item around it
// or else the next visible element stands in for it.
export function scrollToFragment(root: HTMLElement, fragment: string): void {
  const target = findFragmentTarget(fragment);
  if (!target) {
    return;
  }

  const isVisible = (element: Element): boolean =>
    element.getBoundingClientRect().height > 0;
  const block = target.closest("h1, h2, h3, h4, h5, h6, p, li, dt, dd, td, th");
  if (!isVisible(target) && block && isVisible(block)) {
    block.scrollIntoView();
    return;
  }

  const following = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  following.currentNode = target;
  let element: Element | null = target;
  while (element && !isVisible(element)) {
    element = following.nextNode() as Element | null;
  }
  (element ?? target).scrollIntoView();
}
