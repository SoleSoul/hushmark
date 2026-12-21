import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchDocument } from "./documentWatch";
import type { WatchedDocument } from "./documentWatch";

describe("watchDocument", () => {
  let shown: WatchedDocument | null;
  let onDisk: string | null;
  const reload = vi.fn(async () => {
    shown = { path: "doc.md", version: onDisk };
  });

  beforeEach(() => {
    vi.useFakeTimers();
    reload.mockClear();
    shown = { path: "doc.md", version: "1" };
    onDisk = "1";
    watchDocument({ shown: () => shown, readVersion: async () => onDisk, reload });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reloads once after the file changes", async () => {
    await vi.advanceTimersByTimeAsync(5000);
    expect(reload).not.toHaveBeenCalled();

    onDisk = "2";
    await vi.advanceTimersByTimeAsync(5000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("waits for a file that is still being written, but not forever", async () => {
    let version = 2;
    const writing = setInterval(() => {
      version += 1;
      onDisk = String(version);
    }, 50);

    await vi.advanceTimersByTimeAsync(1500);
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1500);
    expect(reload).toHaveBeenCalled();
    clearInterval(writing);
  });

  it("keeps the document when its file disappears, and reloads it on return", async () => {
    onDisk = null;
    await vi.advanceTimersByTimeAsync(3000);
    expect(reload).not.toHaveBeenCalled();

    onDisk = "2";
    await vi.advanceTimersByTimeAsync(3000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does nothing while no document may be reloaded, then catches up", async () => {
    const document = shown;
    shown = null;
    onDisk = "2";
    await vi.advanceTimersByTimeAsync(3000);
    expect(reload).not.toHaveBeenCalled();

    shown = document;
    await vi.advanceTimersByTimeAsync(3000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("keeps checking after a failed reload", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    reload.mockRejectedValueOnce(new Error("busy"));
    onDisk = "2";
    await vi.advanceTimersByTimeAsync(5000);
    expect(reload).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});
