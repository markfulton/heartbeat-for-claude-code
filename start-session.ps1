# start-session.ps1 : Opens a new desktop session composer by link (never with a folder in the link),
# optionally picks a recent folder and a model and effort in the composer's own menus through Windows
# accessibility, verifies what the composer shows, then presses Send. Never touches a trust box.
param([string]$Label, [string]$Prompt, [string]$FolderName = '', [string]$Model = '', [string]$Effort = '',
      [string]$WaitFile = '', [int]$WaitSeconds = 60, [int]$DelaySeconds = 0, [string]$Log = '')
function Say($m) { $line = "$(Get-Date -Format 'HH:mm:ss') [locked=$([bool](Get-Process LogonUI -ErrorAction SilentlyContinue))] $m"; $line; if ($Log) { Add-Content -Path $Log -Value $line } }
if ($DelaySeconds) { Start-Sleep -Seconds $DelaySeconds }
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [System.Windows.Automation.AutomationElement]; $root = $A::RootElement
$T = [System.Windows.Automation.TreeScope]; $C = [System.Windows.Automation.Condition]::TrueCondition
# Start fix (0.13.1): a request could be typed into a new chat and never sent when the app was slow to bring
# back a window that had been hidden for a while; the Send button was not found in time. The window is restored
# and brought forward before and after the link, and readiness waits up to 90 s for the new chat to hold this
# request and show its Send button.
# Cover fix (0.13.2): the same symptom when another window fully covered the app. app-window.ps1 says why
# and holds the window handling: AppShow raises the app above the other windows and takes focus, AppRelease
# undoes it.
. (Join-Path $PSScriptRoot 'app-window.ps1')
function Wins { AppWins }
function All { $o = @(); foreach ($tw in (Wins)) { $o += $tw.FindAll($T::Descendants, $C) }; $o }
$sendCond = New-Object System.Windows.Automation.AndCondition((New-Object System.Windows.Automation.PropertyCondition($A::NameProperty, 'Send')), (New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)))
function SendBtn { foreach ($w in (Wins)) { $b = $w.FindFirst($T::Descendants, $sendCond); if ($b) { return $b } }; $null }
function PromptText { $e = @(All | Where-Object { $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Edit' -and $_.Current.Name -eq 'Prompt' })[0]; $v = ''; if ($e) { try { $v = $e.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value } catch { try { $v = $e.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern).DocumentRange.GetText(300) } catch {} } }; $v }
function Btn($prefix) { @(All | Where-Object { $_.Current.Name -like "$prefix*" -and $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Button' })[0] }
function Expand($el) { $el.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Expand(); Start-Sleep -Milliseconds 900 }
function Collapse($el) { try { $el.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Collapse() } catch {}; Start-Sleep -Milliseconds 500 }
function Pick($el) { try { $el.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select() } catch { $el.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Expand() }; Start-Sleep -Milliseconds 900 }
function Trust { @(All | Where-Object { $_.Current.Name -eq 'Trust workspace' -and $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Button' }).Count }

# Queue until unlock: never fire the link while the screen is locked.
$waited = 0
while (Get-Process LogonUI -ErrorAction SilentlyContinue) { if ($waited -eq 0) { Say "screen locked; start queued" }; Start-Sleep -Seconds 2; $waited += 2; if ($waited -ge 3600) { Say "STOP: still locked after 60 minutes"; return } }
if ($waited) { Say "unlocked after $waited s; waiting 3 s for the desktop"; Start-Sleep -Seconds 3 }
$full = "$Label. $Prompt"; $t0 = Get-Date
$wasMin = @(AppHandles | Where-Object { [HBAppWin]::IsIconic($_) }).Count
$stateBefore = AppState
$sent = $false
AppRemember
try {
  AppShow
  Start-Process ("claude://code/new?q=" + [uri]::EscapeDataString($full))
  $ready = $false; $nextShow = 2
  while (-not $ready -and ((Get-Date) - $t0).TotalSeconds -lt 90) {
    Start-Sleep -Milliseconds 600
    # Send alone is not enough: an idle session already on screen has one. The new chat must hold this request.
    if ((SendBtn) -and (PromptText).StartsWith($Label)) { $ready = $true; break }
    # Raise again every few seconds: the link can open a window that was closed to the tray, and another
    # program can come to the front while this waits.
    if (((Get-Date) - $t0).TotalSeconds -ge $nextShow) { AppShow; $nextShow += 4 }
  }
  Say "composer ready=$ready after $([int]((Get-Date)-$t0).TotalSeconds) s (window was minimized: $([bool]$wasMin); before: $stateBefore; now: $(AppState)) elements=$(@(All).Count) trustBox=$(Trust)"
  if (-not $ready -or (Trust)) {
    if ((PromptText).StartsWith($Label)) { Say "STAGED: the request is typed into a new chat in the app, but Send could not be pressed" }
    Say "STOP: composer not usable"; return
  }

  # The composer remembers the last environment used (a cloud one, or another local one such as a drive).
  # Work started from a message always runs on this computer, and the folder menu only exists there.
  $envBtn = Btn 'Environment: '
  if ($envBtn -and $envBtn.Current.Name -ne 'Environment: This computer') {
    Say "environment was: $($envBtn.Current.Name)"
    Expand $envBtn
    $here = @(All | Where-Object { $_.Current.ControlType.ProgrammaticName -eq 'ControlType.RadioButton' -and $_.Current.Name -like 'This computer*' })[0]
    if ($here) { Pick $here } else { Say "This computer not offered" }
    $envBtn = Btn 'Environment: '; if ($envBtn) { Collapse $envBtn }
    Say "environment now: $((Btn 'Environment: ').Current.Name) trustBox=$(Trust)"
  }

  if ($FolderName) {
    Expand (Btn 'Folder: ')
    $f = @(All | Where-Object { $_.Current.ControlType.ProgrammaticName -eq 'ControlType.RadioButton' -and $_.Current.Name -eq $FolderName })[0]
    if ($f) { Pick $f } else { Say "folder '$FolderName' not in recent list" }
    $fb = Btn 'Folder: '; if ($fb) { Collapse $fb }
    Say "folder now: $((Btn 'Folder: ').Current.Name) trustBox=$(Trust)"
    if (Trust) { Say "STOP: trust box after folder choice; not pressing anything"; return }
  }
  if ($Model) {
    Expand (Btn 'Model: ')
    Pick (@(All | Where-Object { $_.Current.ControlType.ProgrammaticName -eq 'ControlType.RadioButton' -and $_.Current.Name -eq $Model })[0])
    if ($Effort) {
      if (@(All | Where-Object { $_.Current.Name -like 'Effort *' }).Count -eq 0) { Expand (Btn 'Model: ') }
      Pick (@(All | Where-Object { $_.Current.ControlType.ProgrammaticName -eq 'ControlType.MenuItem' -and $_.Current.Name -like 'Effort *' })[0])
      $e = @(All | Where-Object { $_.Current.ControlType.ProgrammaticName -match 'RadioButton|MenuItem' -and $_.Current.Name -match "^$Effort\b" })[0]
      if ($e) { Pick $e } else { Say "effort '$Effort' not offered" }
    }
    Collapse (Btn 'Model: ')
    Say "model now: $((Btn 'Model: ').Current.Name)"
  }
  $a = All
  $edit = @($a | Where-Object { $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Edit' -and $_.Current.Name -eq 'Prompt' })[0]
  $txt = ''; if ($edit) { try { $txt = $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value } catch { try { $txt = $edit.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern).DocumentRange.GetText(300) } catch {} } }
  $send = @($a | Where-Object { $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Button' -and $_.Current.Name -eq 'Send' -and $_.Current.IsEnabled })
  $mOk = (-not $Model) -or ((Btn 'Model: ').Current.Name -eq "Model: $Model $Effort".Trim())
  $fOk = (-not $FolderName) -or ((Btn 'Folder: ').Current.Name -match [regex]::Escape($FolderName) + '$')
  $eb = Btn 'Environment: '
  $eOk = (-not $eb) -or ($eb.Current.Name -eq 'Environment: This computer')
  if (-not $eOk) { Say "NOT sent: environment is $($eb.Current.Name), not this computer"; return }
  if ($txt.StartsWith($Label) -and $send.Count -eq 1 -and $mOk -and $fOk -and -not (Trust)) {
    $send[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    Say "SEND pressed after $([int]((Get-Date)-$t0).TotalSeconds) s"
    $sent = $true
    # Keep the app on top until the new chat has let go of the request, so the hand-over is not cut short.
    $gone = $false
    for ($k = 0; $k -lt 16 -and -not $gone; $k++) { Start-Sleep -Milliseconds 500; if (-not (PromptText).StartsWith($Label)) { $gone = $true } }
    if (-not $gone) { Say "note: the new chat still shows the request 8 s after Send" }
  } else { if ($txt.StartsWith($Label)) { Say "STAGED: the request is typed into a new chat in the app, but Send was not pressed" }; Say "NOT sent: promptOk=$($txt.StartsWith($Label)) send=$($send.Count) modelOk=$mOk folderOk=$fOk trustBox=$(Trust)"; return }
  if ($WaitFile) {
    for ($j = 0; $j -lt ($WaitSeconds / 2); $j++) { Start-Sleep -Seconds 2; if (Test-Path $WaitFile) { break } }
    Say "result file present: $(Test-Path $WaitFile) after $([int]((Get-Date)-$t0).TotalSeconds) s"
    if (Test-Path $WaitFile) { Get-Content $WaitFile | ForEach-Object { Say "  $_" } }
  }
} finally {
  # Lower the app again. After a send, hand focus back to the window that had it. After a stop, the app stays
  # in front so the waiting request is the first thing seen.
  if ($sent) { AppRelease -GiveBack } else { AppRelease }
}
