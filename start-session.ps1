# start-session.ps1 : Opens a new desktop session composer by link (never with a folder in the link),
# optionally picks a recent folder and a model and effort in the composer's own menus through Windows
# accessibility, verifies what the composer shows, then presses Send. Never touches a trust box.
# It also writes the names those menus offer to state\menus.json, for picks.mjs to match your words against.
param([string]$Label, [string]$Prompt, [string]$FolderName = '', [string]$Model = '', [string]$Effort = '',
      [string]$WaitFile = '', [int]$WaitSeconds = 60, [int]$DelaySeconds = 0, [string]$Log = '', [switch]$NoSend,
      [string]$FallbackFolder = '', [string]$MenusFile = '')
function Say($m) { $line = "$(Get-Date -Format 'HH:mm:ss') [locked=$([bool](Get-Process LogonUI -ErrorAction SilentlyContinue))] $m"; $line; if ($Log) { Add-Content -Path $Log -Value $line } }
# With no -FallbackFolder given, the fallback is the folder that message requests use (direct.folder in
# state\config.json beside this file). Pass -FallbackFolder none to have no fallback.
if (-not $FallbackFolder) { try { $FallbackFolder = "$((Get-Content -Raw (Join-Path $PSScriptRoot 'state\config.json') | ConvertFrom-Json).direct.folder)" } catch { $FallbackFolder = '' } }
if ($FallbackFolder -eq 'none') { $FallbackFolder = '' }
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
# One menu fix (0.14.1). The app's new chat screen now has ONE menu for where the work runs. Its button
# reads "Folder: <name>" or "Environment: <name>" (the same menu under either word), and the separate
# "Environment: This computer" and "Folder: <name>" pair is gone. In it each folder on this computer is a
# check box: "<name>" when chosen, "<name> , add to this session, ..." when not. Recent folders are at the top
# and the rest are under "Folders". Ticking one replaces the chosen folder and closes the menu. The helper
# looked for a radio button with the folder's name, or for a Folder button that was not there, and stopped
# before the model and Send. Both the one menu screen and the older two menu screen are handled.
function Kind($el) { $el.Current.ControlType.ProgrammaticName }
function PlaceBtn { $b = Btn 'Folder: '; if (-not $b) { $b = Btn 'Environment: ' }; $b }
function FolderBoxes { @(All | Where-Object { (Kind $_) -eq 'ControlType.CheckBox' }) }
function IsOn($el) { try { "$($el.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Current.ToggleState)" -eq 'On' } catch { $false } }
# The folder's own box: the unticked one carries the "add to this session" words, the ticked one only the name.
function FolderBox($name) { @(FolderBoxes | Where-Object { $_.Current.Name -like "$name , *" -or ($_.Current.Name -eq $name -and (IsOn $_)) })[0] }
function MenuEntry($name) { @(All | Where-Object { (Kind $_) -eq 'ControlType.MenuItem' -and $_.Current.Name -eq $name })[0] }
# Saved environment fix (0.16.1). The menu's "Folders" list holds only the eight or so folders used most
# recently. A start that named any other folder found no box to tick and stopped before Send, even when the
# app knew the place as a saved environment. Saved environments on this computer are in the "Environments"
# list of the same menu, a few shown and the rest behind "Show N more". Each is a radio button
# "<name> , edit environment, ...". Choosing one sets the button to "Environment: <name>", and a freshly
# opened menu then shows one ticked box with that name, the same as for a folder. So when no folder box
# carries the wanted name, a saved environment with that name is chosen. When the app has neither, the start
# uses -FallbackFolder (the folder every message request uses) and no longer stops.
function Norm($s) { ("$s" -replace '[^A-Za-z0-9]', '').ToLower() }
function EnvName($el) { ($el.Current.Name -split ' , edit environment')[0] }
# A saved environment on this computer. "<name> , environment settings" entries are a different kind and are left alone.
function EnvRadio($name) {
  $list = @(All | Where-Object { (Kind $_) -eq 'ControlType.RadioButton' -and $_.Current.Name -like '* , edit environment*' })
  $hit = @($list | Where-Object { (EnvName $_) -eq $name })[0]
  if (-not $hit) { $hit = @($list | Where-Object { (Norm (EnvName $_)) -eq (Norm $name) })[0] }
  $hit
}
function MoreEnvs { @(All | Where-Object { (Kind $_) -eq 'ControlType.MenuItem' -and $_.Current.Name -match '^Show \d+ more' })[0] }
# Menu record (0.17.0). The listener reads a message for a model, an effort and a folder ("start a new
# session using Fable 5.2 high"), so it needs the names the app's own menus offer. Whatever a start sees while
# a menu is open is kept here and written to state\menus.json when the start ends. The model list and each
# model's effort list replace what the file held; folders and saved environments are added to it, because one
# look at the menu shows only part of them.
if (-not $MenusFile) { $MenusFile = Join-Path $PSScriptRoot 'state\menus.json' }
$script:Seen = @{ models = @(); folders = @(); environments = @(); efforts = @{} }
$script:SawMoreModels = $false
function See($key, $names) { foreach ($n in @($names)) { $n = "$n".Trim(); if ($n -and ($script:Seen[$key] -notcontains $n)) { $script:Seen[$key] += $n } } }
function SeePlaces {
  try {
    See 'folders' (@(FolderBoxes | ForEach-Object { ($_.Current.Name -split ' , ')[0] }))
    See 'environments' (@(All | Where-Object { (Kind $_) -eq 'ControlType.RadioButton' -and $_.Current.Name -like '* , edit environment*' } | ForEach-Object { EnvName $_ }))
  } catch {}
}
function RadioNames { @(All | Where-Object { (Kind $_) -eq 'ControlType.RadioButton' } | ForEach-Object { "$($_.Current.Name)".Trim() } | Where-Object { $_ }) }
function SaveSeen {
  try {
    $old = $null; if (Test-Path $MenusFile) { try { $old = Get-Content -Raw $MenusFile -ErrorAction Stop | ConvertFrom-Json } catch {} }
    $out = [ordered]@{ at = (Get-Date -Format 's'); models = @(); efforts = [ordered]@{}; folders = @(); environments = @() }
    # The menu's first list is always seen whole. The older models behind "More models" are seen only when a
    # start asks for one, so until that list is opened again the ones recorded earlier are kept.
    $models = @($script:Seen.models)
    if ($old -and $old.models -and -not $script:SawMoreModels) { foreach ($n in @($old.models)) { if ($models -notcontains $n) { $models += $n } } }
    $out.models = @($models)
    if ($old -and $old.efforts) { foreach ($pr in $old.efforts.PSObject.Properties) { $out.efforts[$pr.Name] = @($pr.Value) } }
    foreach ($k in @($script:Seen.efforts.Keys)) { if (@($script:Seen.efforts[$k]).Count) { $out.efforts[$k] = @($script:Seen.efforts[$k]) } }
    foreach ($key in 'folders', 'environments') {
      $list = @($script:Seen[$key])
      if ($old -and $old.$key) { foreach ($n in @($old.$key)) { if ($list -notcontains $n) { $list += $n } } }
      $out[$key] = @($list)
    }
    if ($out.models.Count -or $out.folders.Count -or $out.environments.Count) { ($out | ConvertTo-Json -Depth 5) | Set-Content -Path $MenusFile -Encoding UTF8 }
  } catch {}
}
# Chooses a folder, or failing that a saved environment, by name. Sets $script:Chosen to the name the ticked box
# carries afterwards, or to '' when the app's menu offers no such place. Leaves the menu open or closed as the
# app left it; the caller reads the choice back from a freshly opened menu.
$script:Chosen = ''
function ChoosePlace($name) {
  $script:Chosen = ''
  if (-not (MenuEntry 'Folders') -and -not (FolderBoxes).Count) { Expand (PlaceBtn) }
  SeePlaces
  $box = FolderBox $name
  if (-not $box) { $more = MenuEntry 'Folders'; if ($more) { Expand $more; SeePlaces; $box = FolderBox $name } }
  if ($box) {
    if (-not (IsOn $box)) {
      # Ticking a folder replaces the chosen one and closes the menu.
      $box.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Toggle(); Start-Sleep -Milliseconds 1300
      Say "chose folder '$name'"
    }
    $script:Chosen = $name; return
  }
  $envs = MenuEntry 'Environments'
  if (-not $envs) { return }
  Expand $envs
  SeePlaces
  $r = EnvRadio $name
  if (-not $r) {
    $m = MoreEnvs
    if ($m) {
      try { $m.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() } catch { try { Expand $m } catch {} }
      Start-Sleep -Milliseconds 1100
      SeePlaces
      $r = EnvRadio $name
    }
  }
  if (-not $r) { return }
  $en = EnvName $r
  $sel = $false; try { $sel = $r.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected } catch {}
  if (-not $sel) { $r.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select(); Start-Sleep -Milliseconds 1400 }
  Say "chose saved environment '$en' (no folder box named '$name')"
  $script:Chosen = $en
}
# The model menu's "Effort <level>" entry, and a step that leaves the model menu and its Effort list open.
function EffortItem { @(All | Where-Object { (Kind $_) -eq 'ControlType.MenuItem' -and $_.Current.Name -like 'Effort *' })[0] }
function EffortOpen {
  if (-not (EffortItem)) { Expand (Btn 'Model: ') }
  $it = EffortItem
  if ($it) {
    $st = ''; try { $st = "$($it.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Current.ExpandCollapseState)" } catch {}
    if ($st -ne 'Expanded') { Pick $it }
  }
}
function Trust { @(All | Where-Object { $_.Current.Name -eq 'Trust workspace' -and $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Button' }).Count }

# Queue until unlock: never fire the link while the screen is locked.
$waited = 0
while (Get-Process LogonUI -ErrorAction SilentlyContinue) { if ($waited -eq 0) { Say "screen locked; start queued" }; Start-Sleep -Seconds 2; $waited += 2; if ($waited -ge 3600) { Say "STOP: still locked after 60 minutes"; return } }
if ($waited) { Say "unlocked after $waited s; waiting 3 s for the desktop"; Start-Sleep -Seconds 3 }
$full = "$Label. $Prompt"; $t0 = Get-Date
$wasMin = @(AppHandles | Where-Object { [HBAppWin]::IsIconic($_) }).Count
$stateBefore = AppState
$sent = $false
$effortMissing = $false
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
  Say "composer ready=$ready after $([int]((Get-Date)-$t0).TotalSeconds) s (window was minimized: $([bool]$wasMin); idle before: $($script:AppIdleBefore) s; before: $stateBefore; now: $(AppState)) elements=$(@(All).Count) trustBox=$(Trust)"
  if (-not $ready -or (Trust)) {
    if ((PromptText).StartsWith($Label)) { Say "STAGED: the request is typed into a new chat in the app, but Send could not be pressed" }
    Say "STOP: composer not usable"; return
  }

  # Runs on. The new chat screen now has a third menu, "Runs on: Local", with Local, Cloud and
  # Other machines. It keeps the last choice like the others. Work started from a message always runs on this
  # computer, so anything else is set back to Local here and checked again before Send.
  $runsBtn = Btn 'Runs on: '
  if ($runsBtn -and $runsBtn.Current.Name -ne 'Runs on: Local') {
    Say "runs on was: $($runsBtn.Current.Name)"
    Expand $runsBtn
    $loc = @(All | Where-Object { (Kind $_) -eq 'ControlType.RadioButton' -and $_.Current.Name -eq 'Local' })[0]
    if ($loc) { Pick $loc } else { Say "Local is not offered in the Runs on menu" }
    $runsBtn = Btn 'Runs on: '; if ($runsBtn) { Collapse $runsBtn }
    Say "runs on now: $((Btn 'Runs on: ').Current.Name) trustBox=$(Trust)"
  }

  # The composer remembers the last environment used (a cloud one, or another local one such as a drive).
  # Work started from a message always runs on this computer, and the folder menu only exists there.
  $envBtn = Btn 'Environment: '; $folderBtn = Btn 'Folder: '
  $oneMenu = $false   # true on the one menu screen
  $boxOk = $false     # one menu screen: the wanted folder is ticked and no other folder is
  if ($envBtn -and $folderBtn) {
    # Two menus. The folder menu only lists folders when the environment is this computer.
    if ($envBtn.Current.Name -ne 'Environment: This computer') {
      Say "environment was: $($envBtn.Current.Name)"
      Expand $envBtn
      $here = @(All | Where-Object { (Kind $_) -eq 'ControlType.RadioButton' -and $_.Current.Name -like 'This computer*' })[0]
      if ($here) { Pick $here } else { Say "This computer not offered" }
      $envBtn = Btn 'Environment: '; if ($envBtn) { Collapse $envBtn }
      Say "environment now: $((Btn 'Environment: ').Current.Name) trustBox=$(Trust)"
    }
  } elseif ($envBtn -or $folderBtn) {
    # One button. Open it to see which screen this is.
    $was = (PlaceBtn).Current.Name
    Expand (PlaceBtn)
    $here = @(All | Where-Object { (Kind $_) -eq 'ControlType.RadioButton' -and $_.Current.Name -like 'This computer*' })[0]
    if ($here) {
      # Two menu screen that was left on a cloud environment: the Folder menu appears once this computer is chosen.
      Say "environment was: $was"; Pick $here
      $envBtn = Btn 'Environment: '; if ($envBtn) { Collapse $envBtn }
      Say "environment now: $((Btn 'Environment: ').Current.Name) trustBox=$(Trust)"
    } else {
      $oneMenu = [bool]((MenuEntry 'Folders') -or (FolderBoxes).Count)
      Say "place menu was: $was (one menu: $oneMenu)"
      if ($oneMenu) { SeePlaces }
      # Fewer openings: the menu used to open three times for every start. When the wanted folder is already
      # the only one ticked, this one look is enough. The menu stays open for the folder step below.
      if ($oneMenu -and $FolderName) {
        $on = @(FolderBoxes | Where-Object { IsOn $_ })
        if ($on.Count -eq 1 -and $on[0].Current.Name -eq $FolderName) { $boxOk = $true }
      }
      if (-not ($oneMenu -and $FolderName -and -not $boxOk)) { $pb = PlaceBtn; if ($pb) { Collapse $pb } }
    }
  }

  if ($FolderName -and $oneMenu -and $boxOk) {
    Say "folder already: $((PlaceBtn).Current.Name) ticked=1 ok=True trustBox=$(Trust)"
  } elseif ($FolderName -and $oneMenu) {
    # The menu is still open from the look above.
    ChoosePlace $FolderName
    $want = $script:Chosen
    if (-not $want) {
      Say "'$FolderName' is not in the menu's folder list or its saved environments"
      if ($FallbackFolder -and $FallbackFolder -ne $FolderName) {
        # From a closed menu, so the lists are read fresh.
        $pb = PlaceBtn; if ($pb) { Collapse $pb }
        ChoosePlace $FallbackFolder
        $want = $script:Chosen
        if ($want) { Say "FALLBACK: starting in '$want' instead of '$FolderName'" } else { Say "'$FallbackFolder' is not in the menu either" }
      }
    }
    # Read it back from a freshly opened menu: the wanted place is ticked, and no other is.
    $pb = PlaceBtn; if ($pb) { Collapse $pb }
    Expand (PlaceBtn)
    $on = @(FolderBoxes | Where-Object { IsOn $_ })
    $boxOk = [bool]$want -and ($on.Count -eq 1) -and ($on[0].Current.Name -eq $want)
    $pb = PlaceBtn; if ($pb) { Collapse $pb }
    Say "folder now: $((PlaceBtn).Current.Name) ticked=$($on.Count) ok=$boxOk trustBox=$(Trust)"
    if (Trust) { Say "STOP: trust box after folder choice; not pressing anything"; return }
  } elseif ($FolderName) {
    $fb = Btn 'Folder: '
    if (-not $fb) { Say "NOT sent: the new chat has no menu that lists folders"; return }
    Expand $fb
    $f = @(All | Where-Object { (Kind $_) -eq 'ControlType.RadioButton' -and $_.Current.Name -eq $FolderName })[0]
    if ($f) { Pick $f } else { Say "folder '$FolderName' not in recent list" }
    $fb = Btn 'Folder: '; if ($fb) { Collapse $fb }
    Say "folder now: $((Btn 'Folder: ').Current.Name) trustBox=$(Trust)"
    if (Trust) { Say "STOP: trust box after folder choice; not pressing anything"; return }
  }
  # A model, an effort, or both (0.17.0). Either one can be empty: an empty model keeps the model the new chat
  # already shows, and an empty effort keeps that model's level.
  $efKey = ''
  if ($Model -or $Effort) {
    if (-not (Btn 'Model: ')) { Say "NOT sent: the new chat has no Model menu"; return }
    $mbWas = (Btn 'Model: ').Current.Name
    if ($mbWas -ne "Model: $Model $Effort".Trim()) { Say "model was: $mbWas" }
    # The models are the choices that appear when the menu opens; the app has other radio buttons of its own.
    $preRadios = @(RadioNames)
    Expand (Btn 'Model: ')
    $modelNames = @(RadioNames | Where-Object { $preRadios -notcontains $_ }); See 'models' $modelNames
    $mr = $null
    if ($Model) {
      $mr = @(All | Where-Object { $_.Current.ControlType.ProgrammaticName -eq 'ControlType.RadioButton' -and $_.Current.Name -eq $Model })[0]
      if (-not $mr) {
        # Older models sit behind "More models".
        $mm = MenuEntry 'More models'
        if ($mm) {
          try { Expand $mm } catch { try { $mm.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() } catch {} }
          Start-Sleep -Milliseconds 900
          $moreNames = @(RadioNames | Where-Object { ($preRadios -notcontains $_) -and ($modelNames -notcontains $_) }); See 'models' $moreNames
          if ($moreNames.Count) { $script:SawMoreModels = $true }
          $modelNames += $moreNames
          $mr = @(All | Where-Object { $_.Current.ControlType.ProgrammaticName -eq 'ControlType.RadioButton' -and $_.Current.Name -eq $Model })[0]
        }
      }
      # A name the menu does not offer no longer stops the helper here. The check before Send still refuses
      # to send on the wrong model, and the listener then starts again with the usual one.
      if ($mr) { Pick $mr } else { Say "model '$Model' not offered (the menu has: $($modelNames -join ', '))" }
    }
    if ($Effort) {
      EffortOpen
      # The model the levels belong to: the one asked for when the menu offers it, or the one the new chat
      # already showed.
      if ($mr) { $efKey = $Model }
      if (-not $efKey) { $cur = $mbWas -replace '^Model: ', ''; $efKey = "$(@($modelNames | Where-Object { $cur -eq $_ -or $cur -like "$_ *" } | Sort-Object Length -Descending)[0])" }
      # The effort levels this model offers: the choices that appeared when the Effort list opened, by first
      # word ("Medium Recommended" is Medium).
      if ($efKey) { try { $script:Seen.efforts[$efKey] = @(All | Where-Object { (Kind $_) -match 'RadioButton|MenuItem' } | ForEach-Object { "$($_.Current.Name)".Trim() } | Where-Object { $_ -and ($preRadios -notcontains $_) -and ($modelNames -notcontains $_) -and ($_ -notlike 'Effort *') -and ($_ -notlike 'More *') -and ($_ -notlike 'Enable*') } | ForEach-Object { ($_ -split '\s+')[0] } | Select-Object -Unique) } catch {} }
      # Ultracode is a check box in the Effort list that stays on from the last chat that used
      # it. It makes a session plan and run a multi-agent workflow, which nobody asked for by message, so it
      # is switched off for a start from a message.
      $uc = @(All | Where-Object { (Kind $_) -eq 'ControlType.CheckBox' -and $_.Current.Name -like 'Ultracode*' })[0]
      if ($uc -and (IsOn $uc)) {
        $uc.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Toggle(); Start-Sleep -Milliseconds 900
        Say "Ultracode was on; switched off"
        EffortOpen
      }
      $e = @(All | Where-Object { $_.Current.ControlType.ProgrammaticName -match 'RadioButton|MenuItem' -and $_.Current.Name -match "^$Effort\b" })[0]
      # A model can offer fewer levels than another, or none. That no longer stops the start (0.17.0): the
      # model is still checked before Send, and the level stays as the app set it.
      if ($e) { Pick $e } else { Say "effort '$Effort' not offered$(if ($efKey) { " for $efKey" }); left as the app set it"; $effortMissing = $true }
    }
    Collapse (Btn 'Model: ')
    Say "model now: $((Btn 'Model: ').Current.Name)"
  }
  $a = All
  $edit = @($a | Where-Object { $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Edit' -and $_.Current.Name -eq 'Prompt' })[0]
  $txt = ''; if ($edit) { try { $txt = $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value } catch { try { $txt = $edit.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern).DocumentRange.GetText(300) } catch {} } }
  $send = @($a | Where-Object { $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Button' -and $_.Current.Name -eq 'Send' -and $_.Current.IsEnabled })
  # The button reads "Model: <name> <level>". A model given without a level is checked by its name, a level
  # given without a model by the level, and a level the model does not offer is not held against the start.
  $mbNow = ''; $mbEl = Btn 'Model: '; if ($mbEl) { $mbNow = $mbEl.Current.Name }
  $nameOk = (-not $Model) -or ($mbNow -eq "Model: $Model") -or ($mbNow -like "Model: $Model *")
  if ($Model -and $Effort) { $mOk = ($mbNow -eq "Model: $Model $Effort") -or ($effortMissing -and $nameOk) }
  elseif ($Model) { $mOk = $nameOk }
  elseif ($Effort -and $efKey) { $mOk = $effortMissing -or ($mbNow -eq "Model: $efKey $Effort") }
  elseif ($Effort) { $mOk = $effortMissing -or ($mbNow -like "Model: * $Effort") }
  else { $mOk = $true }
  $eb = Btn 'Environment: '
  if ($oneMenu) {
    # One menu: a folder on this computer is ticked, and it is the only one.
    $fOk = (-not $FolderName) -or $boxOk
    $eOk = $true
  } else {
    $fb = Btn 'Folder: '
    $fOk = (-not $FolderName) -or ([bool]$fb -and $fb.Current.Name -match [regex]::Escape($FolderName) + '$')
    $eOk = (-not $eb) -or ($eb.Current.Name -eq 'Environment: This computer')
  }
  if (-not $eOk) { Say "NOT sent: environment is $($eb.Current.Name), not this computer"; return }
  $rb = Btn 'Runs on: '
  if ($rb -and $rb.Current.Name -ne 'Runs on: Local') { Say "NOT sent: the new chat is set to $($rb.Current.Name), not this computer"; return }
  if ($NoSend -and $txt.StartsWith($Label) -and $send.Count -eq 1 -and $mOk -and $fOk -and -not (Trust)) {
    Say "WOULD SEND: every check passed; this was a test run, so Send was not pressed"; return
  }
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
} catch {
  # A menu or button was not where this helper expects it. Say so in one line the owner can read, never
  # an empty failure.
  $why = "$($_.Exception.Message)" -replace '\s+', ' '
  $typed = $false; try { $typed = (PromptText).StartsWith($Label) } catch {}
  if ($typed) { Say "STAGED: the request is typed into a new chat in the app, but Send was not pressed" }
  Say "NOT sent: the new chat screen was not as expected ($why)"
} finally {
  # Lower the app again. After a send, hand focus back to the window that had it. After a stop, the app stays
  # in front so the waiting request is the first thing seen.
  if ($sent) { AppRelease -GiveBack } else { AppRelease }
  SaveSeen
}
