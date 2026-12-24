# send-to-session.ps1 : puts one message into an EXISTING desktop session and presses Send.
# It opens the session by the app's own link, checks from the app's record that this exact session is the one
# in front, places the text in the message box through Windows accessibility, re-reads it, and only then sends.
# It never touches a trust box, a permission prompt or any menu.
# -KeepDraft: when the message box already holds unsent text, stop and leave it. Used for a session that
# Heartbeat did not start itself, where that text can be something the person is still typing.
param([string]$SessionId, [string]$Text, [string]$RecordFile = '', [string]$Log = '', [switch]$KeepDraft)
function Say($m) { $line = "$(Get-Date -Format 'HH:mm:ss') [locked=$([bool](Get-Process LogonUI -ErrorAction SilentlyContinue))] $m"; $line; if ($Log) { Add-Content -Path $Log -Value $line } }
if ($SessionId -notmatch '^local_[0-9a-f-]{36}$') { Say "STOP: bad session id"; return }
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [System.Windows.Automation.AutomationElement]; $root = $A::RootElement
$T = [System.Windows.Automation.TreeScope]; $C = [System.Windows.Automation.Condition]::TrueCondition
# Cover fix (0.13.2): the app stops reporting its screen while another window fully covers it, so the
# message box read here could be the one from the screen shown before the link. app-window.ps1 says why and
# holds the window handling: AppShow raises the app above the other windows and takes focus, AppRelease undoes it.
. (Join-Path $PSScriptRoot 'app-window.ps1')
function All { $o = @(); foreach ($tw in (AppWins)) { $o += $tw.FindAll($T::Descendants, $C) }; $o }
function Prompt { @(All | Where-Object { $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Edit' -and $_.Current.Name -eq 'Prompt' })[0] }
function ReadEdit($e) { try { $e.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value } catch { '' } }
function Trust { @(All | Where-Object { $_.Current.Name -eq 'Trust workspace' -and $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Button' }).Count }
function FocusedAt { if ($RecordFile -and (Test-Path $RecordFile)) { try { [int64]((Get-Content -Raw $RecordFile | ConvertFrom-Json).lastFocusedAt) } catch { 0 } } else { 0 } }

# Queue until unlock: the app does not draw while the screen is locked.
$waited = 0
while (Get-Process LogonUI -ErrorAction SilentlyContinue) { if ($waited -eq 0) { Say "screen locked; message queued" }; Start-Sleep -Seconds 2; $waited += 2; if ($waited -ge 3600) { Say "STOP: still locked after 60 minutes"; return } }
if ($waited) { Start-Sleep -Seconds 3 }

$before = FocusedAt
$t0 = Get-Date
$stateBefore = AppState
$sent = $false
AppRemember
try {
  AppShow
  Start-Process "claude://claude.ai/epitaxy/$SessionId"
  # Give the app time to draw the session it was asked for before its message box is read.
  Start-Sleep -Milliseconds 1500
  AppShow
  $edit = $null
  for ($i = 0; $i -lt 20 -and -not $edit; $i++) { Start-Sleep -Milliseconds 700; $edit = Prompt; if (-not $edit -and ($i % 4) -eq 3) { AppShow } }
  Say "window before: $stateBefore; now: $(AppState)"
  if (-not $edit -or (Trust)) { Say "STOP: session did not open with a message box"; return }
  if ($RecordFile) {
    $ok = $false
    for ($i = 0; $i -lt 10 -and -not $ok; $i++) { if ((FocusedAt) -gt $before) { $ok = $true } else { Start-Sleep -Milliseconds 500 } }
    if (-not $ok) {
      # A session that was already in front gets no new focus time when its link is opened. It is still the one
      # in front when no other session has been focused since it was. A later focus rewrites that session's record,
      # so only records written after this one's focus time need reading.
      $mine = FocusedAt
      $later = 0
      if ($mine -gt 0) {
        $since = [DateTimeOffset]::FromUnixTimeMilliseconds($mine).LocalDateTime
        $rootDir = Split-Path (Split-Path (Split-Path $RecordFile))
        foreach ($f in (Get-ChildItem -Path $rootDir -Recurse -Filter 'local_*.json' -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -gt $since -and $_.FullName -ne $RecordFile })) {
          try { if ((Get-Content -Raw $f.FullName) -match '"lastFocusedAt":\s*(\d+)') { if ([int64]$Matches[1] -gt $mine) { $later++ } } } catch {}
        }
        if ($later -eq 0) { $ok = $true; Say "session was already the one in front" }
      }
      if (-not $ok) { Say "STOP: the app did not record this session as the one in front ($later focused later)"; return }
    }
  }
  $flat = ($Text -replace '\s+', ' ').Trim()
  # Read the message box again: the one found above can belong to the screen shown before the session opened.
  $edit = Prompt
  if (-not $edit) { Say "STOP: the message box went away"; return }
  $had = (ReadEdit $edit).Trim()
  if ($had -and $KeepDraft) { Say "STOP: the message box holds unsent text ($($had.Length) chars); left as it is"; return }
  if ($had) { Say "note: the message box held unsent text ($($had.Length) chars); it is replaced" }
  try { $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($flat) } catch { Say "STOP: could not place the text: $($_.Exception.Message)"; return }
  Start-Sleep -Milliseconds 900
  $now = (ReadEdit (Prompt)).Trim()
  $send = @(All | Where-Object { $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Button' -and $_.Current.Name -eq 'Send' -and $_.Current.IsEnabled })
  if ($now -eq $flat -and $send.Count -eq 1 -and -not (Trust)) {
    $send[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    Say "SEND pressed into $SessionId after $([int]((Get-Date)-$t0).TotalSeconds) s"
    $sent = $true
    Start-Sleep -Milliseconds 1500
  } else { Say "NOT sent: textOk=$($now -eq $flat) send=$($send.Count) trustBox=$(Trust)" }
} finally {
  if ($sent) { AppRelease -GiveBack } else { AppRelease }
}
