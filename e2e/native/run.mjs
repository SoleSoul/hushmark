// Native tests: start the real app, press real keys and click real menus
// through the operating system, and check what reached the reader. They cover
// what the browser tests cannot: the WebView's own shortcuts, keyboard layouts,
// native menus and dialogs, and operating-system integration.
//
//   node e2e/native/run.mjs <path to the app executable>
//
// They take over the keyboard focus and, on Windows, install and remove
// Hushmark for the current user, so they run only in CI unless
// HUSHMARK_NATIVE_TESTS=1 is set.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

if (!process.env.CI && process.env.HUSHMARK_NATIVE_TESTS !== "1") {
  console.error("These tests take over the desktop. Set HUSHMARK_NATIVE_TESTS=1 to run them here.");
  process.exit(2);
}

const TIMEOUT_MS = 15_000;
// The first start on a fresh machine also sets up the WebView. On Windows release
// runners that took 8 seconds twice and more than 15 once.
const FIRST_START_TIMEOUT_MS = 60_000;
// Long enough for a WebView that wrongly restarts to ask for its first view.
const QUIET_MS = 1_500;

const executable = resolve(process.argv[2]);
const { platform } = process;
const driver = await import(`./${platform}.mjs`);
const folder = mkdtempSync(join(realpathSync(tmpdir()), "hushmark native "));
const results = resolve("test-results");
mkdirSync(results, { recursive: true });

const isMac = platform === "darwin";
const titleOf = (name) => (isMac ? name : `${name} - Hushmark`);
const keys = isMac
  ? { home: "Command+Shift+H", back: ["Command+["], open: "Command+O", reload: ["Command+R"] }
  : {
      home: "Ctrl+H",
      back: ["Alt+Left", "BrowserBack"],
      open: "Ctrl+O",
      reload: ["F5", "Ctrl+F5", "Ctrl+R", "Ctrl+Shift+R", "Refresh"],
    };

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function until(description, check, timeout = TIMEOUT_MS) {
  const deadline = Date.now() + timeout;
  for (;;) {
    let last;
    try {
      last = await check();
    } catch (error) {
      last = error;
    }
    if (last && !(last instanceof Error)) {
      return last;
    }
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting: ${description}${last instanceof Error ? ` (${last.message})` : ""}`);
    }
    await sleep(100);
  }
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function document(name, text) {
  const path = join(folder, name);
  writeFileSync(path, text);
  return path;
}

// Starts the app and records the commands its frontend sends.
function launch(...args) {
  const child = spawn(executable, args, {
    env: { ...process.env, ...driver.environment, HUSHMARK_TRACE: "1" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const app = { pid: child.pid, commands: [], exitCode: undefined };
  child.stdout.setEncoding("utf8").on("data", (text) => {
    app.commands.push(...[...text.matchAll(/^Hushmark trace: (\w+)/gm)].map(([, name]) => name));
  });
  child.on("exit", (code) => (app.exitCode = code ?? "killed"));
  app.count = (name) => app.commands.filter((command) => command === name).length;
  app.stop = async () => {
    child.kill();
    await until("the app to stop", () => app.exitCode !== undefined);
  };
  return app;
}

const showsTitle = (app, title, timeout) =>
  until(`a window titled "${title}"`, async () => (await driver.title(app.pid)) === title, timeout);

async function press(app, chord) {
  await driver.focus(app.pid);
  await driver.press(chord);
}

async function reloads(app, action) {
  const before = app.count("reload_document");
  await action();
  await until("the document to be read again", () => app.count("reload_document") > before);
}

let failures = 0;
async function step(name, run) {
  const started = Date.now();
  try {
    await run();
    console.log(`  ok    ${name} (${Date.now() - started} ms)`);
  } catch (error) {
    failures += 1;
    console.log(`  FAIL  ${name}\n        ${error.message}`);
    console.log(`::error title=Native test::${name}: ${error.message}`);
    await driver.screenshot(join(results, `native-${failures}.png`)).catch(() => undefined);
  }
}

await driver.start?.();

const first = document("first.md", "# First\n\nOne paragraph.\n");
const second = document("second.md", "# Second\n");

console.log("Reader");
let app = launch(first);
await step("opens the document named at launch", () =>
  showsTitle(app, titleOf("first.md"), FIRST_START_TIMEOUT_MS),
);

for (const chord of keys.reload) {
  await step(`${chord} reads the document again`, () => reloads(app, () => press(app, chord)));
}
await step("a changed file is read again by itself", () =>
  reloads(app, () => document("first.md", "# First\n\nAnother paragraph.\n")),
);

await step(`${keys.home} shows Home`, async () => {
  await press(app, keys.home);
  await showsTitle(app, "Hushmark");
});
for (const chord of keys.reload) {
  await step(`${chord} on Home changes nothing`, async () => {
    await press(app, chord);
    await sleep(QUIET_MS);
    assert(app.count("load_initial_view") === 1, "the WebView restarted");
    assert((await driver.title(app.pid)) === "Hushmark", "Home was left");
  });
}
for (const chord of keys.back) {
  await step(`${chord} returns to the document`, async () => {
    if ((await driver.title(app.pid)) !== "Hushmark") {
      await press(app, keys.home);
      await showsTitle(app, "Hushmark");
    }
    await press(app, chord);
    await showsTitle(app, titleOf("first.md"));
  });
}
await step(`${keys.open} opens the system's file dialog, and Escape closes it`, async () => {
  await press(app, keys.open);
  await until("the file dialog", () => driver.hasDialog(app.pid));
  await sleep(500);
  await driver.press("Escape");
  await until("the file dialog to close", async () => !(await driver.hasDialog(app.pid)));
  await reloads(app, () => press(app, keys.reload[0]));
});

if (driver.useHebrewKeyboard) {
  console.log("Hebrew keyboard");
  await step("switches to a Hebrew keyboard", async () => {
    await driver.focus(app.pid);
    await driver.useHebrewKeyboard(app.pid);
  });
  await step("Ctrl+R reads the document again", () => reloads(app, () => press(app, "Ctrl+R")));
  await step("Ctrl+H shows Home, and Ctrl+R there changes nothing", async () => {
    await press(app, "Ctrl+H");
    await showsTitle(app, "Hushmark");
    await press(app, "Ctrl+R");
    await sleep(QUIET_MS);
    assert(app.count("load_initial_view") === 1, "the WebView restarted");
  });
}

console.log("Slow document");
await step("a document that takes very long to read does not freeze the window", async () => {
  // Rendering time grows with the square of the nesting depth.
  const slow = launch(document("slow.md", `${">".repeat(50_000)} deep\n`));
  try {
    await showsTitle(slow, "Hushmark");
    await press(slow, keys.open);
    await until("the file dialog", () => driver.hasDialog(slow.pid));
    assert((await driver.title(slow.pid)) === "Hushmark", "the document was read too soon to test anything");
  } finally {
    await slow.stop();
  }
});

const context = {
  app: () => app,
  assert,
  document,
  executable,
  first,
  folder,
  launch,
  press,
  reloads,
  second,
  showsTitle,
  sleep,
  step,
  titleOf,
  until,
};
await driver.platformTests?.(context);

if (app.exitCode === undefined) {
  await app.stop();
}
await driver.stop?.();
rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
console.log(failures === 0 ? "Native tests passed." : `${failures} native test(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
