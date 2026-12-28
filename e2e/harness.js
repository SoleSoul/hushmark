// Test-only stand-in for the Tauri IPC bridge. It serves documents that
// the Rust renderer exported to e2e/fixtures, records every command, and
// lets tests emit backend events such as macOS menu commands. The tests install
// it before the page's own scripts, and it reads documents through a function
// they expose, so the page keeps the app's Content Security Policy unchanged.
//
// Query parameters: doc (example path), platform (linux, windows, macos).
(() => {
  const params = new URLSearchParams(location.search);
  const platform = params.get("platform") ?? "linux";
  const root = "/examples";
  const callbacks = new Map();
  const listeners = new Map();
  let nextCallbackId = 1;

  const harness = {
    calls: [],
    // Set by tests to simulate a write; versions of files never written are "1".
    versions: {},
    dialogResult: null,
    // Windows setup, offered when a test provides its status. Tests set what each
    // setup command changes, or the message of the error it throws.
    setupStatus: window.__initialSetupStatus ?? null,
    setupResults: {},
    pendingOpenDocuments: window.__initialPendingOpenDocuments ?? [],
    emit(event, payload) {
      for (const handlerId of listeners.get(event) ?? []) {
        callbacks.get(handlerId)?.({ event, id: handlerId, payload });
      }
    },
    commands(name) {
      return this.calls.filter(([command]) => command === name).map(([, args]) => args);
    },
  };
  window.__hushmark = harness;

  const versionOf = (path) => harness.versions[path] ?? "1";

  async function loadDocument(path) {
    const fileName = path.split("/").pop();
    const html = await window.__readFixture(path.slice(root.length + 1));
    return html === null
      ? { path, navigationRoot: root, fileName, html: null, error: `Hushmark could not find ${path}.`, version: null }
      : { path, navigationRoot: root, fileName, html, error: null, version: versionOf(path) };
  }

  function runSetup(command) {
    const result = harness.setupResults[command];
    if (typeof result === "string") {
      throw new Error(result);
    }
    harness.setupStatus = { ...harness.setupStatus, message: null, ...result };
    return harness.setupStatus;
  }

  const commands = {
    get_setup_status: () => harness.setupStatus,
    toggle_install: () => runSetup("toggle_install"),
    toggle_open_with_support: () => runSetup("toggle_open_with_support"),
    toggle_context_menu: () => runSetup("toggle_context_menu"),
    remove_all_integration: () => runSetup("remove_all_integration"),
    async load_initial_view() {
      const doc = params.get("doc");
      return {
        platform,
        capabilities: { setup: harness.setupStatus !== null },
        document: doc
          ? await loadDocument(`${root}/${doc}`)
          : { path: null, navigationRoot: null, fileName: null, html: null, error: null, version: null },
      };
    },
    load_dropped_document: ({ path }) => loadDocument(path),
    reload_document: ({ path }) => loadDocument(path),
    document_version: ({ path }) => versionOf(path),
    async load_linked_document({ currentPath, href }) {
      const [target, fragment] = href.split("#");
      const resolved = new URL(decodeURIComponent(target), `file://${currentPath}`).pathname;
      return { document: await loadDocument(resolved), fragment: fragment ? `#${fragment}` : null };
    },
    "plugin:dialog|open": () => harness.dialogResult,
    "plugin:event|listen": ({ event, handler }) => {
      listeners.set(event, [...(listeners.get(event) ?? []), handler]);
      return handler;
    },
    macos_frontend_ready: () => harness.pendingOpenDocuments.splice(0),
  };

  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__TAURI_INTERNALS__ = {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { windowLabel: "main", label: "main" },
    },
    transformCallback(callback) {
      const id = nextCallbackId++;
      callbacks.set(id, callback);
      return id;
    },
    unregisterCallback(id) {
      callbacks.delete(id);
    },
    async invoke(command, args) {
      harness.calls.push([command, args]);
      const handler = commands[command];
      return handler ? handler(args ?? {}) : null;
    },
  };
})();
