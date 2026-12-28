import { describe, expect, it } from "vitest";
import { isAppShortcut, SHORTCUTS } from "./shortcuts";

function keydown(
  key: string,
  modifiers: Partial<
    Pick<KeyboardEvent, "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">
  > = {},
): KeyboardEvent {
  return {
    key,
    code: "",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...modifiers,
  } as KeyboardEvent;
}

describe("isAppShortcut", () => {
  it("uses Control on Windows and Linux and Command on macOS", () => {
    expect(isAppShortcut(keydown("o", { ctrlKey: true }), SHORTCUTS.open, "windows")).toBe(true);
    expect(isAppShortcut(keydown("o", { metaKey: true }), SHORTCUTS.open, "windows")).toBe(false);
    expect(isAppShortcut(keydown("o", { metaKey: true }), SHORTCUTS.open, "macos")).toBe(true);
    expect(isAppShortcut(keydown("o", { ctrlKey: true }), SHORTCUTS.open, "macos")).toBe(false);
  });

  it("ignores letter case but rejects extra modifiers", () => {
    expect(isAppShortcut(keydown("P", { ctrlKey: true }), SHORTCUTS.print, "linux")).toBe(true);
    expect(
      isAppShortcut(keydown("p", { ctrlKey: true, shiftKey: true }), SHORTCUTS.print, "linux"),
    ).toBe(false);
    expect(
      isAppShortcut(keydown("p", { ctrlKey: true, altKey: true }), SHORTCUTS.print, "linux"),
    ).toBe(false);
  });

  it("accepts zoom in with or without Shift", () => {
    expect(isAppShortcut(keydown("=", { ctrlKey: true }), SHORTCUTS.zoomIn, "windows")).toBe(true);
    expect(
      isAppShortcut(keydown("+", { ctrlKey: true, shiftKey: true }), SHORTCUTS.zoomIn, "windows"),
    ).toBe(true);
  });

  it("requires Shift for the macOS Help shortcut", () => {
    expect(
      isAppShortcut(keydown("h", { metaKey: true, shiftKey: true }), SHORTCUTS.home, "macos"),
    ).toBe(true);
    expect(isAppShortcut(keydown("h", { metaKey: true }), SHORTCUTS.home, "macos")).toBe(false);
  });

  it("supports keyboard and dedicated browser keys for Back", () => {
    expect(isAppShortcut(keydown("ArrowLeft", { altKey: true }), SHORTCUTS.back, "linux")).toBe(true);
    expect(isAppShortcut(keydown("BrowserBack"), SHORTCUTS.back, "linux")).toBe(true);
    expect(isAppShortcut(keydown("ArrowLeft"), SHORTCUTS.back, "linux")).toBe(false);
  });

  it("covers every WebView reload key, so none restarts Hushmark", () => {
    for (const [key, modifiers] of [
      ["F5", {}],
      ["F5", { shiftKey: true }],
      ["F5", { ctrlKey: true }],
      ["r", { ctrlKey: true }],
      ["R", { ctrlKey: true, shiftKey: true }],
      ["BrowserRefresh", {}],
    ] as const) {
      expect(isAppShortcut(keydown(key, modifiers), SHORTCUTS.reload, "windows")).toBe(true);
    }
    expect(isAppShortcut(keydown("r", { metaKey: true }), SHORTCUTS.reload, "macos")).toBe(true);
    expect(isAppShortcut(keydown("r"), SHORTCUTS.reload, "windows")).toBe(false);
  });

  it("recognizes keys that WebKitGTK reports without a name", () => {
    const unnamed = (code: string) => keydown("Unidentified", { code });
    expect(isAppShortcut(unnamed("BrowserRefresh"), SHORTCUTS.reload, "linux")).toBe(true);
    expect(isAppShortcut(unnamed("BrowserBack"), SHORTCUTS.back, "linux")).toBe(true);
    expect(isAppShortcut(unnamed("BrowserForward"), SHORTCUTS.forward, "linux")).toBe(true);
    expect(isAppShortcut(unnamed(""), SHORTCUTS.reload, "linux")).toBe(false);
  });

  it("finds letters by position on keyboards without Latin letters", () => {
    const hebrew = keydown("\u05e8", { code: "KeyR", ctrlKey: true });
    expect(isAppShortcut(hebrew, SHORTCUTS.reload, "windows")).toBe(true);
    expect(isAppShortcut(hebrew, SHORTCUTS.open, "windows")).toBe(false);
    // Latin layouts that move letters, such as Dvorak, go by the letter.
    const dvorak = keydown("p", { code: "KeyR", ctrlKey: true });
    expect(isAppShortcut(dvorak, SHORTCUTS.reload, "windows")).toBe(false);
    expect(isAppShortcut(dvorak, SHORTCUTS.print, "windows")).toBe(true);
  });
});
