import { describe, expect, it } from "vitest";
import { matchBlock } from "./documentReload";

const list = (text: string): string[] => text.split(" ").filter(Boolean);
const match = (before: string, after: string, index: number) =>
  matchBlock(list(before), list(after), index);

describe("matchBlock", () => {
  it("follows a block when text is added or removed above it", () => {
    expect(match("a b c d", "a x y b c d", 2)).toEqual({ before: 2, after: 4 });
    expect(match("a b c d", "c d", 3)).toEqual({ before: 3, after: 1 });
  });

  it("ignores changes below the block", () => {
    expect(match("a b c", "a b c d e", 1)).toEqual({ before: 1, after: 1 });
  });

  it("tells repeated blocks apart by what surrounds them", () => {
    expect(match("p p p p", "new p p p p", 2)).toEqual({ before: 2, after: 3 });
  });

  it("finds a block between separate edits", () => {
    expect(match("a b c d e", "a x c y z e", 2)).toEqual({ before: 2, after: 2 });
    expect(match("a b c d e", "a x w c y e", 2)).toEqual({ before: 2, after: 3 });
  });

  it("uses a neighbor when the block itself was edited", () => {
    expect(match("a b c", "a B c", 1)).toEqual({ before: 0, after: 0 });
    expect(match("b c", "B x c", 0)).toEqual({ before: 1, after: 2 });
  });

  it("finds nothing in an unrelated or empty document", () => {
    expect(match("a b", "x y", 0)).toBeNull();
    expect(match("a b", "", 0)).toBeNull();
    expect(match("", "a b", 0)).toBeNull();
    expect(match("", "", 0)).toBeNull();
  });
});
