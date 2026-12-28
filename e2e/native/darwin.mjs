// Drives the app through System Events, which needs the Accessibility
// permission that GitHub's macOS runners grant to scripts. The executable must
// be the one inside Hushmark.app, so that the system knows it as that app.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const MODIFIERS = { Command: "command down", Shift: "shift down", Control: "control down" };

function run(command, ...args) {
  return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

const systemEvents = (script) => run("osascript", "-e", `tell application "System Events" to ${script}`);
const process_ = (pid) => `(first process whose unix id is ${pid})`;
const menuItem = (pid, menu, item) =>
  `menu item "${item}" of menu 1 of menu bar item "${menu}" of menu bar 1 of ${process_(pid)}`;

const windowCount = (pid) => Number(systemEvents(`count windows of ${process_(pid)}`));

export const title = (pid) =>
  windowCount(pid) === 0 ? null : systemEvents(`get name of window 1 of ${process_(pid)}`);
export const hasDialog = (pid) =>
  Number(systemEvents(`count sheets of window 1 of ${process_(pid)}`)) > 0;

export function focus(pid) {
  systemEvents(`set frontmost of ${process_(pid)} to true`);
}

export function press(chord) {
  const parts = chord.split("+");
  const key = parts.pop();
  const using = parts.length > 0 ? ` using {${parts.map((part) => MODIFIERS[part]).join(", ")}}` : "";
  systemEvents(key === "Escape" ? "key code 53" : `keystroke "${key.toLowerCase()}"${using}`);
}

// The first print sheet looks for network printers, for which newer macOS
// versions ask permission in a window of their own, above the app.
function declineSystemPrompt() {
  try {
    systemEvents('click (first button of window 1 of process "UserNotificationCenter" whose name starts with "Don")');
  } catch {
    // No prompt is shown.
  }
}

export async function screenshot(path) {
  run("screencapture", "-x", path);
}

export async function platformTests({
  app, assert, executable, folder, press: pressIn, reloads, second, showsTitle, sleep, step, until,
}) {
  const bundle = executable.slice(0, executable.indexOf(".app/") + 4);
  const { pid } = app();
  const clickMenu = (menu, item) => {
    focus(pid);
    systemEvents(`click ${menuItem(pid, menu, item)}`);
  };
  const isEnabled = (menu, item) => systemEvents(`get enabled of ${menuItem(pid, menu, item)}`) === "true";
  const isChecked = (menu, item) =>
    systemEvents(`get value of attribute "AXMenuItemMarkChar" of ${menuItem(pid, menu, item)}`) === "✓";

  console.log("Menus");
  await step("View > Reload reads the document again", () => reloads(app(), () => clickMenu("View", "Reload")));
  await step("Go > Home / Help shows Home, where document commands are disabled", async () => {
    clickMenu("Go", "Home / Help");
    await showsTitle(app(), "Hushmark");
    await until("Reload and Print to be disabled", () => !isEnabled("View", "Reload") && !isEnabled("File", "Print…"));
  });
  await step("Go > Back returns to the document and enables them", async () => {
    clickMenu("Go", "Back");
    await showsTitle(app(), "first.md");
    await until("Reload and Print to be enabled", () => isEnabled("View", "Reload") && isEnabled("File", "Print…"));
  });
  await step("View > Full Width, then Command-L, switch the layout", async () => {
    clickMenu("View", "Full Width");
    await until("Full Width to be checked", () => isChecked("View", "Full Width") && !isChecked("View", "Page"));
    await pressIn(app(), "Command+L");
    await until("Page to be checked", () => isChecked("View", "Page") && !isChecked("View", "Full Width"));
  });
  await step("Command-P opens the print sheet, and Escape closes it", async () => {
    await pressIn(app(), "Command+P");
    await until("the print sheet", () => hasDialog(pid));
    await until("the print sheet to close", async () => {
      await sleep(1_000);
      declineSystemPrompt();
      focus(pid);
      press("Escape");
      await sleep(500);
      return !hasDialog(pid);
    });
  });

  console.log("Window and Finder");
  await step("Command-W hides the window and keeps the app running", async () => {
    await pressIn(app(), "Command+W");
    await until("no window", () => windowCount(pid) === 0);
    assert(app().exitCode === undefined, "the app quit");
  });
  await step("clicking the Dock icon shows the same document again", async () => {
    run("open", "-a", bundle);
    await showsTitle(app(), "first.md");
    assert(app().count("load_initial_view") === 1, "the reader restarted");
  });
  await step("opening a file in Finder while running shows it", async () => {
    run("open", "-a", bundle, second);
    await showsTitle(app(), "second.md");
  });
  await step("Command-Q quits", async () => {
    await pressIn(app(), "Command+Q");
    await until("the app to quit", () => app().exitCode !== undefined);
    assert(app().exitCode === 0, `the app exited with ${app().exitCode}`);
  });
  await step("opening a file in Finder starts the app with it", async () => {
    const log = join(folder, "finder.log");
    run("open", "-a", bundle, "--env", "HUSHMARK_TRACE=1", "--stdout", log, second);
    const started = await until("the app to start", () => Number(run("pgrep", "-f", executable).split("\n")[0]));
    try {
      await until('a window titled "second.md"', () => title(started) === "second.md");
      assert(existsSync(log) && /load_initial_view/.test(readFileSync(log, "utf8")), "no trace was written");
    } finally {
      process.kill(started);
    }
  });
}
