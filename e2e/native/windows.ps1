# Helper for win32.mjs: runs one command per input line and answers in JSON.
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class Native {
    delegate bool EnumProc(IntPtr window, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback, IntPtr data);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int size);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint from, uint to, bool attach);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr LoadKeyboardLayout(string id, uint flags);
    [DllImport("user32.dll")] static extern IntPtr GetKeyboardLayout(uint thread);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref GuiThreadInfo info);
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, Input[] inputs, int size);

    [StructLayout(LayoutKind.Sequential)] struct GuiThreadInfo {
        public int size; public uint flags; public IntPtr active, focus, capture, menuOwner, moveSize, caret;
        public int left, top, right, bottom;
    }
    // The union's largest member is MOUSEINPUT, which sets its size.
    [StructLayout(LayoutKind.Sequential)] struct KeyInput { public ushort key, scan; public uint flags, time; public IntPtr extra; public long padding; }
    [StructLayout(LayoutKind.Sequential)] struct Input { public uint type; public KeyInput key; }

    public class Window { public IntPtr Handle; public string Title; public string Class; }

    public static List<Window> Windows(uint pid) {
        var found = new List<Window>();
        EnumWindows((window, data) => {
            uint owner; GetWindowThreadProcessId(window, out owner);
            if (owner == pid && IsWindowVisible(window)) {
                var title = new StringBuilder(512); GetWindowText(window, title, 512);
                var name = new StringBuilder(256); GetClassName(window, name, 256);
                found.Add(new Window { Handle = window, Title = title.ToString(), Class = name.ToString() });
            }
            return true;
        }, IntPtr.Zero);
        return found;
    }

    public static bool Focus(IntPtr window) {
        uint ignored, me = GetCurrentThreadId();
        uint other = GetWindowThreadProcessId(GetForegroundWindow(), out ignored);
        AttachThreadInput(me, other, true);
        SetForegroundWindow(window);
        AttachThreadInput(me, other, false);
        return GetForegroundWindow() == window;
    }

    static IntPtr FocusedChild(IntPtr window, out uint thread) {
        uint ignored; thread = GetWindowThreadProcessId(window, out ignored);
        var info = new GuiThreadInfo(); info.size = Marshal.SizeOf(typeof(GuiThreadInfo));
        // Thread 0 asks about the foreground window, whose focus can be in the WebView's process.
        GetGUIThreadInfo(0, ref info);
        IntPtr focus = info.focus == IntPtr.Zero ? window : info.focus;
        thread = GetWindowThreadProcessId(focus, out ignored);
        return focus;
    }

    public static void RequestLayout(IntPtr window, string id) {
        uint thread; IntPtr focus = FocusedChild(window, out thread);
        PostMessage(focus, 0x0050, IntPtr.Zero, LoadKeyboardLayout(id, 1)); // WM_INPUTLANGCHANGEREQUEST
    }

    public static int Layout(IntPtr window) {
        uint thread; FocusedChild(window, out thread);
        return (int)(GetKeyboardLayout(thread).ToInt64() & 0xffff);
    }

    public static void Send(ushort key, bool up) {
        var input = new Input { type = 1 };
        bool extended = key == 0x25 || key == 0xA6 || key == 0xA8;
        input.key.key = key; input.key.scan = (ushort)MapVirtualKey(key, 0);
        input.key.flags = (up ? 2u : 0u) | (extended ? 1u : 0u);
        if (SendInput(1, new[] { input }, Marshal.SizeOf(typeof(Input))) != 1)
            throw new Exception("SendInput failed: " + Marshal.GetLastWin32Error());
    }
}
"@

$Keys = @{ Ctrl = 0x11; Alt = 0x12; Shift = 0x10; Left = 0x25; Escape = 0x1B; F4 = 0x73; F5 = 0x74; BrowserBack = 0xA6; Refresh = 0xA8 }
$DialogClass = "#32770"

function Get-Reader([uint32]$ProcessId) {
    [Native]::Windows($ProcessId) | Where-Object { $_.Class -ne $DialogClass -and $_.Title -like "*Hushmark*" } | Select-Object -First 1
}
function Get-ReaderTitle($ProcessId) { $window = Get-Reader $ProcessId; if ($window) { $window.Title } }
function Test-Dialog($ProcessId) { @([Native]::Windows($ProcessId) | Where-Object { $_.Class -eq $DialogClass }).Count -gt 0 }

function Set-ReaderFocus($ProcessId) {
    $window = Get-Reader $ProcessId
    if (-not $window) { throw "the app has no window" }
    foreach ($attempt in 1..20) {
        if ([Native]::GetForegroundWindow() -eq $window.Handle -or [Native]::Focus($window.Handle)) { return }
        Start-Sleep -Milliseconds 100
    }
    throw "the app's window could not be brought to the front"
}

function Send-Chord($Chord) {
    $codes = @($Chord -split "\+" | ForEach-Object { if ($Keys.ContainsKey($_)) { $Keys[$_] } else { [int][char]$_ } })
    foreach ($code in $codes) { [Native]::Send($code, $false); Start-Sleep -Milliseconds 20 }
    [array]::Reverse($codes)
    foreach ($code in $codes) { [Native]::Send($code, $true); Start-Sleep -Milliseconds 20 }
}

function Use-HebrewKeyboard($ProcessId) {
    $window = Get-Reader $ProcessId
    foreach ($attempt in 1..20) {
        if ([Native]::Layout($window.Handle) -eq 0x040D) { return }
        [Native]::RequestLayout($window.Handle, "0000040D")
        Start-Sleep -Milliseconds 250
    }
    throw "the Hebrew keyboard layout was not accepted"
}

function Find-Element($ProcessId, $Name) {
    $window = Get-Reader $ProcessId
    if (-not $window) { return $null }
    $root = [Windows.Automation.AutomationElement]::FromHandle($window.Handle)
    $isButton = New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::ControlTypeProperty), ([Windows.Automation.ControlType]::Button)
    $root.FindAll([Windows.Automation.TreeScope]::Descendants, $isButton) |
        Where-Object { ($_.Current.Name -eq $Name -or $_.Current.Name -like "$Name *" -or ($Name.Contains("*") -and $_.Current.Name -like $Name)) -and $_.Current.IsEnabled } |
        Select-Object -First 1
}
function Find-Button($ProcessId, $Name) { $null -ne (Find-Element $ProcessId $Name) }
function Invoke-Button($ProcessId, $Name) {
    $element = Find-Element $ProcessId $Name
    if (-not $element) { return $false }
    $pattern = $null
    # The page's aria attributes decide which of these a button offers; each one clicks it.
    if ($element.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) { $pattern.Invoke() }
    elseif ($element.TryGetCurrentPattern([Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) { $pattern.Toggle() }
    else { $element.GetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern).Expand() }
    $true
}

function Get-ShellItem($Path) { (New-Object -ComObject Shell.Application).Namespace((Split-Path $Path)).ParseName((Split-Path $Path -Leaf)) }
function Invoke-ContextMenu($Path) { (Get-ShellItem $Path).InvokeVerb("OpenWithHushmark") }

function Get-Integration($Path) {
    $classes = "HKCU:\Software\Classes"
    $command = "$classes\Hushmark.md\shell\open\command"
    $owned = @("HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths\Hushmark.exe", "$classes\Hushmark.md", "$classes\Applications\Hushmark.exe") +
        @(".md", ".markdown" | ForEach-Object { "$classes\SystemFileAssociations\$_\shell\OpenWithHushmark" })
    $left = @($owned | Where-Object { Test-Path -LiteralPath $_ })
    foreach ($entry in @("$classes\.md\OpenWithProgids|Hushmark.md", "$classes\.markdown\OpenWithProgids|Hushmark.md", "HKCU:\Software\RegisteredApplications|Hushmark")) {
        $key, $value = $entry -split "\|"
        if ((Test-Path -LiteralPath $key) -and (Get-Item -LiteralPath $key).GetValueNames() -contains $value) { $left += $entry }
    }
    @{
        openWith = $(if (Test-Path -LiteralPath $command) { (Get-Item -LiteralPath $command).GetValue("") } else { $null })
        verbs = @((Get-ShellItem $Path).Verbs() | ForEach-Object { $_.Name.Replace("&", "") })
        keys = $left
    }
}

function Find-Process($Path) { Get-Process | Where-Object { $_.Path -eq $Path } | Select-Object -First 1 -ExpandProperty Id }
function Start-App($Path) { Start-Process -FilePath $Path }
function Stop-App($ProcessId) { Stop-Process -Id $ProcessId -Force; Wait-Process -Id $ProcessId -ErrorAction SilentlyContinue }

function Save-Screenshot($Path) {
    $bounds = [Windows.Forms.SystemInformation]::VirtualScreen
    $image = New-Object Drawing.Bitmap $bounds.Width, $bounds.Height
    [Drawing.Graphics]::FromImage($image).CopyFromScreen($bounds.Location, [Drawing.Point]::Empty, $bounds.Size)
    $image.Save($Path)
}

[Console]::Out.WriteLine("ready")
while ($null -ne ($line = [Console]::In.ReadLine())) {
    try {
        $request = $line | ConvertFrom-Json
        $arguments = @($request.args)
        $result = & $request.command @arguments
        # A function that returns nothing would otherwise be encoded as an empty object.
        if ($null -eq $result) { $result = $null }
        $answer = @{ result = $result }
    } catch {
        $answer = @{ error = "$($request.command): $($_.Exception.Message)" }
    }
    [Console]::Out.WriteLine(($answer | ConvertTo-Json -Compress -Depth 4))
}
