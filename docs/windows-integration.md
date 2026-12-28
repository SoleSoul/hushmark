# Hushmark Windows integration

Hushmark's setup and desktop integration behavior is Windows-only. Hushmark is designed to run as a standalone Tauri executable and can self-install for the current Windows user without admin rights.

Hushmark has no setup command-line mode. On Windows, setup is reached from the empty-state action. Linux setup is handled by packaging rather than by an in-app panel.

## Product identity

The product identity is centralized in:

- Rust: `src-tauri/src/identity.rs`
- Frontend: `src/product.ts`
- Version metadata: `package.json` (read directly by `src-tauri/tauri.conf.json`) and `src-tauri/Cargo.toml`, set together with `node scripts/version.mjs <version>`

Current values:

- Display name: `Hushmark`
- Developer: `Jonathan Lahav`
- Release binary: `hushmark.exe`
- Installed executable: `Hushmark.exe`
- Install directory name: `Hushmark`
- ProgID: `Hushmark.md`
- Context-menu label: `Open with Hushmark`

## Install path

The setup page copies the running executable to:

```text
%LOCALAPPDATA%\Programs\Hushmark\Hushmark.exe
```

The install/update path uses a temporary copy and replaces the existing executable with the Windows file-replacement API when updating. The setup UI treats installation as its own immediate row: checked means the installed copy exists and matches the current executable.

## Registry keys

Hushmark writes only per-user registry entries under `HKCU`.

Open With support creates:

```text
HKCU\Software\Microsoft\Windows\CurrentVersion\App Paths\Hushmark.exe
HKCU\Software\Classes\Hushmark.md
HKCU\Software\Classes\Hushmark.md\DefaultIcon
HKCU\Software\Classes\Hushmark.md\shell\open\command
HKCU\Software\Classes\Applications\Hushmark.exe\shell\open\command
HKCU\Software\Classes\Applications\Hushmark.exe\SupportedTypes
HKCU\Software\Classes\Applications\Hushmark.exe\Capabilities
HKCU\Software\Classes\Applications\Hushmark.exe\Capabilities\FileAssociations
HKCU\Software\RegisteredApplications
HKCU\Software\Classes\.md\OpenWithProgids
HKCU\Software\Classes\.markdown\OpenWithProgids
```

The right-click menu row creates:

```text
HKCU\Software\Classes\SystemFileAssociations\.md\shell\OpenWithHushmark
HKCU\Software\Classes\SystemFileAssociations\.md\shell\OpenWithHushmark\command
HKCU\Software\Classes\SystemFileAssociations\.markdown\shell\OpenWithHushmark
HKCU\Software\Classes\SystemFileAssociations\.markdown\shell\OpenWithHushmark\command
```

The `.md` and `.markdown` `OpenWithProgids` keys and `Software\RegisteredApplications` key are shared Windows keys; Hushmark removes only its own `Hushmark.md` / `Hushmark` values from them.

After install/remove, Hushmark calls `SHChangeNotify(SHCNE_ASSOCCHANGED, ...)` so Explorer can refresh association state.

## Setup control panel behavior

Setup is an immediate integration page reached from the Windows Help page. There is no Apply button or expandable diagnostics section. The current version and whether the running executable is installed or standalone are visible beneath the heading. The Help action reads **Setup** in quiet text when the installed copy is current, and changes to Install, Update, Downgrade, or Reinstall when the running copy calls for an action. Setup places a **Back** action in the same top-right position and target size so the user can return directly to Help. When an installed executable differs from the running build, its version appears directly in the installation row if it can be read.

Rows:

1. **Install Hushmark** copies or replaces `%LOCALAPPDATA%\Programs\Hushmark\Hushmark.exe`. If the installed version is older than the running version, the row reads **Update Hushmark**. If it is newer, the row reads **Downgrade Hushmark**. A same-version executable with different bytes reads **Reinstall Hushmark**. Turning off a current install performs the same complete removal as the uninstall action, so Windows is not left pointing at a missing executable.
2. **Show Hushmark in Open With** installs/updates Hushmark first if needed, then adds or removes only Hushmark Open With registration. If Open With already points at an older installed copy that still exists, the row remains checked while the install row offers the update.
3. **Add right-click menu entry** installs/updates Hushmark first if needed, then adds or removes only Hushmark context-menu entries. If the right-click command points at an older installed copy that still exists, the row remains checked while the install row offers the update.

Each row is the direct control for the state it displays and refreshes from actual file/registry state after the operation. Clicking a current installation row removes the installed copy and its integration; doing this from a separate standalone executable is immediate because that executable remains available. Doing it from the running installed copy expands an inline confirmation before Hushmark removes itself and closes. A separate **Remove installed copy** action appears only when a different installed build must remain distinct from the Update, Downgrade, or Reinstall action. **Remove Hushmark integration** appears only for orphaned registration without an installed executable.

Uninstall removes Hushmark's Open With registration, right-click entries, App Paths/application registration, installed executable, and fixed `Hushmark.exe.tmp` update file. If the installed executable is the currently running process, Hushmark starts a hidden, fixed PowerShell cleanup command from the Windows system directory, with a working directory outside the Hushmark install folder, then exits. It does not download or retain a helper executable or script. `%LOCALAPPDATA%\Programs\Hushmark` is removed only when empty; unrelated files are never removed recursively.

This is a complete removal of files and registry values owned by Hushmark. Windows may independently retain operating-system history or caches, such as event records or Prefetch data; the app does not attempt to erase those system-owned records.

## Default-app behavior

Hushmark does not automatically set itself as the default Markdown app.

Windows 10/11 default-app selection is intentionally user-controlled and stored in protected `UserChoice` entries. Hushmark registers itself as a candidate handler for Open With, but the setup page does not include a Default Apps shortcut or attempt to change the default handler.

## Tests

`e2e/native/win32.mjs` drives the real app on GitHub's Windows runners, in CI and, for the released executable, in the Release workflow. It clicks the Setup page through Windows' accessibility interface and checks the result in the file system, the registry, and Explorer's own list of right-click commands:

- **Install** on Home opens Setup, which installs Hushmark.
- Open With registration is added and removed.
- The right-click entry is offered for a Markdown file and opens it in the installed copy.
- The running installed copy asks before uninstalling, can be cancelled, and then removes its registry entries, its executable, and its folder, and closes.

The browser tests cover the Setup page's other states: the Install, Update, Downgrade, Reinstall, and Setup labels, messages, failed actions, and returning to Home. Unit tests cover the version comparison behind the labels.

The native tests install and remove Hushmark for the current user, so outside CI they refuse to start unless `HUSHMARK_NATIVE_TESTS=1` is set, and they do not touch an existing installation.
