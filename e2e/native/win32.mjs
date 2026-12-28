// Drives the app through windows.ps1, a PowerShell process that sends keys with
// SendInput and clicks buttons through Windows' accessibility interface.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";

const INSTALLED = join(process.env.LOCALAPPDATA, "Programs", "Hushmark", "Hushmark.exe");

let shell;
let answers;

export async function start() {
  shell = spawn(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(import.meta.dirname, "windows.ps1")],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  answers = createInterface({ input: shell.stdout })[Symbol.asyncIterator]();
  await answers.next();
}

export function stop() {
  shell.stdin.end();
}

async function call(command, ...args) {
  shell.stdin.write(`${JSON.stringify({ command, args })}\n`);
  const { value } = await answers.next();
  const { result, error } = JSON.parse(value);
  if (error) {
    throw new Error(error);
  }
  return result;
}

export const title = (pid) => call("Get-ReaderTitle", pid);
export const hasDialog = (pid) => call("Test-Dialog", pid);
export const focus = (pid) => call("Set-ReaderFocus", pid);
export const press = (chord) => call("Send-Chord", chord);
export const useHebrewKeyboard = (pid) => call("Use-HebrewKeyboard", pid);
export const screenshot = (path) => call("Save-Screenshot", path);

export async function platformTests({ app, assert, first, launch, press: pressIn, showsTitle, step, until }) {
  console.log("Setup");
  const click = (pid, name) => until(`a "${name}" button`, () => call("Invoke-Button", pid, name));
  const integration = () => call("Get-Integration", first);

  assert(!existsSync(INSTALLED), "Hushmark is already installed for this user");
  await app().stop();
  const standalone = launch();
  await step("Install on Home opens Setup, which installs Hushmark", async () => {
    await showsTitle(standalone, "Hushmark");
    // About one press in 400 is lost when it comes a tenth of a second after the
    // window appears, right after another Hushmark window closed: the page gets
    // the focus but no click. A second press has always worked, so allow one, but say so.
    await click(standalone.pid, "Install");
    const opened = async () => (await title(standalone.pid)) === "Hushmark Setup";
    await until("Setup", opened, 3_000).catch(async () => {
      console.log("::warning title=Native test::The first press on Install was lost; pressing again");
      await click(standalone.pid, "Install");
    });
    await showsTitle(standalone, "Hushmark Setup");
    await click(standalone.pid, "Install Hushmark");
    await until("the installed copy", () => existsSync(INSTALLED));
    await until("the installed state", () => call("Find-Button", standalone.pid, "Installed copy"));
  });
  await step("Open With can be turned on and off", async () => {
    await click(standalone.pid, "Show Hushmark in Open With");
    await until("the registration", async () => (await integration()).openWith === `"${INSTALLED}" "%1"`);
    await until("the enabled row", () => call("Find-Button", standalone.pid, "Show Hushmark in Open With*Shown"));
    await click(standalone.pid, "Show Hushmark in Open With");
    await until("its removal", async () => (await integration()).openWith === null);
  });
  await step("the right-click entry opens a file in the installed copy", async () => {
    await click(standalone.pid, "Add to the right-click menu");
    await until("the menu entry", async () => (await integration()).verbs.includes("Open with Hushmark"));
    await call("Invoke-ContextMenu", first);
    const pid = await until("the installed copy to start", () => call("Find-Process", INSTALLED));
    await until("the document", async () => (await title(pid)) === "first.md - Hushmark");
    await call("Stop-App", pid);
  });
  await step("Alt+F4 quits", async () => {
    await pressIn(standalone, "Alt+F4");
    await until("the app to quit", () => standalone.exitCode !== undefined);
    assert(standalone.exitCode === 0, `the app exited with ${standalone.exitCode}`);
  });
  await step("the installed copy uninstalls itself after asking", async () => {
    await call("Start-App", INSTALLED);
    const pid = await until("the installed copy to start", () => call("Find-Process", INSTALLED));
    await click(pid, "Setup");
    await click(pid, "Installed copy");
    await click(pid, "Cancel");
    assert(existsSync(INSTALLED), "Cancel removed the installed copy");
    await click(pid, "Installed copy");
    await click(pid, "Uninstall");
    await until("the app to close", async () => (await call("Find-Process", INSTALLED)) === null);
    await until("its folder to be removed", () => !existsSync(dirname(INSTALLED)), 30_000);
    const left = await integration();
    assert(left.keys.length === 0, `left in the registry: ${left.keys.join(", ")}`);
    assert(!left.verbs.includes("Open with Hushmark"), "the right-click entry is still shown");
  });
}
