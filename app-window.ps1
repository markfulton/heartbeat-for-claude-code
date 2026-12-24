# app-window.ps1 : shared by start-session.ps1 and send-to-session.ps1. Makes the Claude app's window one the
# helpers can read and press.
#
# Cover fix (0.13.2): when another window fully covers the app's window (a maximized browser in front of
# it, which is the usual state while its owner is away), the app stops reporting its screen to Windows
# accessibility. The link still puts the request into a new chat, but the helper sees the old screen, never
# finds the new chat's Send button or its menus, and gives up. A plain "bring to front" call does not help
# because Windows refuses it from a background program. So the window is raised above the others for the
# length of the helper's run, focus is taken through the input queue of the window that has it, and both are
# undone when the run ends.
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
if (-not ('HBAppWin' -as [type])) {
  Add-Type @'
using System; using System.Runtime.InteropServices;
public static class HBAppWin {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool f);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int index);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [StructLayout(LayoutKind.Sequential)] struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUTINFO i);
  [DllImport("user32.dll")] static extern void mouse_event(uint flags, int dx, int dy, uint data, UIntPtr extra);
  [DllImport("kernel32.dll")] static extern uint SetThreadExecutionState(uint f);
  // Seconds since the last key press or pointer move. Longer than the display timeout means the display is off.
  public static int IdleSeconds() {
    LASTINPUTINFO i = new LASTINPUTINFO(); i.cbSize = 8;
    if (!GetLastInputInfo(ref i)) return -1;
    return (int)(((uint)Environment.TickCount - i.dwTime) / 1000);
  }
  // Moves the pointer one pixel and back. Windows turns a sleeping display on for that, as for a real move.
  public static void Nudge() { mouse_event(0x0001, 1, 0, 0, UIntPtr.Zero); mouse_event(0x0001, -1, 0, 0, UIntPtr.Zero); }
  // Asks Windows to keep the display on (true) or to go back to its own timeout (false).
  public static void KeepOn(bool on) { SetThreadExecutionState(on ? 0x80000003u : 0x80000000u); }
  // Focus, asked through the input queue of whichever window has it now. Windows refuses a plain request
  // from a background program.
  public static bool Front(IntPtr h) {
    if (GetForegroundWindow() == h) return true;
    uint pid; IntPtr fg = GetForegroundWindow(); uint ft = fg == IntPtr.Zero ? 0 : GetWindowThreadProcessId(fg, out pid); uint me = GetCurrentThreadId();
    bool att = (ft != 0 && ft != me) && AttachThreadInput(me, ft, true);
    BringWindowToTop(h); SetForegroundWindow(h);
    if (att) AttachThreadInput(me, ft, false);
    return GetForegroundWindow() == h;
  }
  public static bool IsPinned(IntPtr h) { return (GetWindowLong(h, -20) & 0x8) != 0; }
  // Above every ordinary window. Needs no focus, so it works when Front is refused.
  public static void Pin(IntPtr h) { SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010); }
  public static void Unpin(IntPtr h) { SetWindowPos(h, new IntPtr(-2), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010); }
  // Of nine points spread over the window, how many show this window on top. 0 means fully covered.
  public static int Seen(IntPtr h) {
    RECT r; if (!GetWindowRect(h, out r)) return -1; int n = 0;
    for (int i = 1; i <= 3; i++) for (int j = 1; j <= 3; j++) {
      POINT p; p.X = r.L + (r.R - r.L) * i / 4; p.Y = r.T + (r.B - r.T) * j / 4;
      if (GetAncestor(WindowFromPoint(p), 2) == h) n++;
    }
    return n;
  }
}
'@
}
$script:AppRoot = [System.Windows.Automation.AutomationElement]::RootElement
$script:AppPinned = @{}   # windows this run raised, so only those are lowered again
$script:AppPrevFront = [IntPtr]::Zero
$script:AppIdleBefore = -1   # seconds without input when the run began (set by AppRemember)
$script:AppWokeAt = $null

# The app's windows, found by its process only. Never by title: a browser tab titled "... - Claude" matched
# that way, and the helper raised and focused the browser too (2026-12-24).
function AppWins {
  $ids = @(Get-Process claude -ErrorAction SilentlyContinue | Where-Object { $_.Path -notmatch 'claude-code' } | ForEach-Object { $_.Id })
  @($script:AppRoot.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition) | Where-Object { $_.Current.ClassName -match 'Chrome_WidgetWin' -and ($ids -contains $_.Current.ProcessId) })
}
function AppHandles { @(AppWins | ForEach-Object { [IntPtr]$_.Current.NativeWindowHandle } | Where-Object { $_ -ne [IntPtr]::Zero }) }

# Call once before the first AppShow: remembers which window had focus, so it can be given back. A window
# that is not visible (a hidden console) is not remembered.
function AppRemember {
  $script:AppIdleBefore = [HBAppWin]::IdleSeconds()
  $fg = [HBAppWin]::GetForegroundWindow(); if ((AppHandles) -notcontains $fg -and [HBAppWin]::IsWindowVisible($fg)) { $script:AppPrevFront = $fg }
}

# Screen off fix: a request could be typed into a new chat and never sent when Windows had switched the
# display off (idle timeout). The app's window had focus and nothing covered it, yet the app went on reporting
# the screen it showed before, so the helper never saw the new chat. The likely cause is that the app does not
# redraw while the display is off, the same as when a window covers it (not proven). So every AppShow also
# wakes the display with a one pixel pointer move and asks Windows to keep it on until AppRelease. The pointer
# move repeats at most every 3 seconds. The helpers log how long the computer had been without input ("idle
# before"), so a failure shows whether the display was off.
function AppWake {
  if ($script:AppWokeAt -and ((Get-Date) - $script:AppWokeAt).TotalSeconds -lt 3) { return }
  $script:AppWokeAt = Get-Date
  try { [HBAppWin]::KeepOn($true); [HBAppWin]::Nudge() } catch {}
}

# Restore, raise above the other windows and take focus. Safe to call again and again.
function AppShow {
  AppWake
  foreach ($h in (AppHandles)) {
    if ([HBAppWin]::IsIconic($h)) { [void][HBAppWin]::ShowWindow($h, 9) } else { [void][HBAppWin]::ShowWindow($h, 5) }
    if (-not [HBAppWin]::IsPinned($h)) { [HBAppWin]::Pin($h); $script:AppPinned["$h"] = $h }
    [void][HBAppWin]::Front($h)
  }
}
# For the log: does the app have focus, and how much of it is on top.
function AppState {
  $o = @(); foreach ($h in (AppHandles)) { $o += "focus=$([HBAppWin]::GetForegroundWindow() -eq $h) seen=$([HBAppWin]::Seen($h))/9" }
  if ($o.Count) { $o -join '; ' } else { 'no app window' }
}
# Undo the raise. With -GiveBack, also hand focus back to the window that had it before the run.
function AppRelease([switch]$GiveBack) {
  try { [HBAppWin]::KeepOn($false) } catch {}
  foreach ($h in @($script:AppPinned.Values)) { if ([HBAppWin]::IsWindow($h)) { [HBAppWin]::Unpin($h) } }
  $script:AppPinned = @{}
  if ($GiveBack -and $script:AppPrevFront -ne [IntPtr]::Zero -and [HBAppWin]::IsWindowVisible($script:AppPrevFront)) { [void][HBAppWin]::Front($script:AppPrevFront) }
}
