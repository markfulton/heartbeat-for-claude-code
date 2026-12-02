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
function All { $o = @(); foreach ($tw in $root.FindAll($T::Children, $C)) { if ($tw.Current.ClassName -match 'Chrome_WidgetWin' -and $tw.Current.Name -match 'Claude') { $o += $tw.FindAll($T::Descendants, $C) } }; $o }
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
Start-Process ("claude://code/new?q=" + [uri]::EscapeDataString($full))
$ready = $false
for ($i = 0; $i -lt 20 -and -not $ready; $i++) { Start-Sleep -Milliseconds 700; if (Btn 'Send') { $ready = $true } }
Say "composer ready=$ready elements=$(@(All).Count) trustBox=$(Trust)"
if (-not $ready -or (Trust)) { Say "STOP: composer not usable"; return }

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
} else { Say "NOT sent: promptOk=$($txt.StartsWith($Label)) send=$($send.Count) modelOk=$mOk folderOk=$fOk trustBox=$(Trust)"; return }
if ($WaitFile) {
  for ($j = 0; $j -lt ($WaitSeconds / 2); $j++) { Start-Sleep -Seconds 2; if (Test-Path $WaitFile) { break } }
  Say "result file present: $(Test-Path $WaitFile) after $([int]((Get-Date)-$t0).TotalSeconds) s"
  if (Test-Path $WaitFile) { Get-Content $WaitFile | ForEach-Object { Say "  $_" } }
}
