// Drives the app under X11 with xdotool. A window manager is needed for dialogs
// to receive the focus: xvfb-run -a node e2e/native/run.mjs <app>
import { execFileSync, spawn } from "node:child_process";

const KEYS = { BrowserBack: "XF86Back", Refresh: "XF86Reload", Ctrl: "ctrl", Alt: "alt", Shift: "shift" };
// Pressed by position: letters stay the same keys in any layout, and xdotool
// adds Alt when it looks up F5 by name.
const KEYCODES = { F5: 71, H: 43, O: 32, R: 27 };

// CI has a session bus without the desktop services that GTK looks for on it,
// and waits half a minute for them at every start.
export const environment = { DBUS_SESSION_BUS_ADDRESS: "disabled:" };

let windowManager;

function run(command, ...args) {
  return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function windows(pid) {
  try {
    return run("xdotool", "search", "--all", "--onlyvisible", "--pid", String(pid), "--name", ".")
      .split("\n")
      .filter(Boolean)
      .map((id) => ({ id, name: run("xdotool", "getwindowname", id) }));
  } catch {
    return [];
  }
}

const isReader = ({ name }) => /Hushmark$/.test(name);
const reader = (pid) => windows(pid).find(isReader);

export async function start() {
  run("setxkbmap", "us");
  windowManager = spawn("openbox", { stdio: "ignore" });
  // Windows cannot be activated until the window manager announces its desktops.
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      run("xdotool", "get_num_desktops");
      return;
    } catch {
      await new Promise((done) => setTimeout(done, 100));
    }
  }
  throw new Error("The window manager did not start.");
}

export function stop() {
  windowManager.kill();
}

export const title = (pid) => reader(pid)?.name ?? null;
export const hasDialog = (pid) => windows(pid).some((window) => !isReader(window));

export function focus(pid) {
  run("xdotool", "windowactivate", "--sync", reader(pid).id);
}

export function press(chord) {
  const parts = chord.split("+").map((key) => KEYS[key] ?? KEYCODES[key] ?? key);
  run("xdotool", "key", parts.join("+"));
}

export function useHebrewKeyboard() {
  run("setxkbmap", "il");
}

export async function screenshot(path) {
  run("import", "-window", "root", path);
}
