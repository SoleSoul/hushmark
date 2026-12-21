// How often the shown file is checked, and how soon again once it has changed.
const CHECK_INTERVAL_MS = 1000;
const SETTLE_INTERVAL_MS = 200;
// A file that never stops changing is still reloaded this often.
const MAX_SETTLE_MS = 1000;

export type WatchedDocument = { path: string; version: string | null };

export type DocumentWatchSource = {
  // The document on screen, or null while it should not be reloaded.
  shown: () => WatchedDocument | null;
  // The file's current version on disk, or null when it is missing.
  readVersion: (path: string) => Promise<string | null>;
  reload: () => Promise<void>;
};

// Reloads the shown document after its file changes. Comparing versions, rather
// than listening for file events, also covers editors that save by replacing the
// file, network folders, and changes made while another document was open.
export function watchDocument(source: DocumentWatchSource): void {
  let changing: { version: string; since: number } | null = null;

  const check = async (): Promise<number> => {
    const shown = source.shown();
    const version = shown ? await source.readVersion(shown.path) : null;
    const current = source.shown();

    if (
      !shown ||
      version === null ||
      version === shown.version ||
      current?.path !== shown.path ||
      current.version !== shown.version
    ) {
      changing = null;
      return CHECK_INTERVAL_MS;
    }

    // Wait until two checks agree, so a half-written file is not shown.
    const since = changing?.since ?? Date.now();
    if (changing?.version !== version && Date.now() - since < MAX_SETTLE_MS) {
      changing = { version, since };
      return SETTLE_INTERVAL_MS;
    }

    changing = null;
    await source.reload();
    return CHECK_INTERVAL_MS;
  };

  const run = (): void => {
    void check()
      .catch((error) => {
        console.warn("failed to check the document for changes", error);
        return CHECK_INTERVAL_MS;
      })
      .then((delay) => setTimeout(run, delay));
  };

  setTimeout(run, CHECK_INTERVAL_MS);
}
