# Stands for "the person is working in another app": own window that takes the focus, then logs every time another
# window takes it (FOCUS) or the mouse moves (MOUSE). Usage: other-app.ps1 <logFile>. Stop it by its process id.
param([string]$log)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Name W -Namespace Qa -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h); [DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(System.IntPtr h, out int p); [DllImport("user32.dll")] public static extern void keybd_event(byte k,byte s,int f,int e);'
$f = New-Object Windows.Forms.Form -Property @{ Text = 'QA-PG other app'; Width = 320; Height = 160; StartPosition = 'Manual'; Location = '40,40' }
$f.Controls.Add((New-Object Windows.Forms.TextBox -Property @{ Dock = 'Fill'; Multiline = $true }))
$script:last = $null; $script:pos = $null; $script:n = 0
function Write-Line($t) { Add-Content -Path $log -Value "$(Get-Date -Format HH:mm:ss.fff) $t" }
$t = New-Object Windows.Forms.Timer -Property @{ Interval = 250 }
$t.Add_Tick({
  $h = [Qa.W]::GetForegroundWindow(); $script:n++
  if ($script:n -eq 2) { [Qa.W]::keybd_event(0x12,0,0,0); [Qa.W]::SetForegroundWindow($f.Handle) | Out-Null; [Qa.W]::keybd_event(0x12,0,2,0); return }
  if ($script:n -lt 6) { return }
  # FG names every change of front window, so the log still says something when this window never got the focus.
  if ($h -ne $script:h) { $q = 0; [Qa.W]::GetWindowThreadProcessId($h, [ref]$q) | Out-Null; Write-Line "FG $((Get-Process -Id $q -ErrorAction SilentlyContinue).ProcessName)"; $script:h = $h }
  $mine = $h -eq $f.Handle; if($script:n -eq 6) { Write-Line "READY mine=$mine"; $script:last = $mine; $script:pos = [Windows.Forms.Cursor]::Position; return }
  if ($mine -ne $script:last) { $p = 0; [Qa.W]::GetWindowThreadProcessId($h, [ref]$p) | Out-Null; if ($mine) { Write-Line 'BACK' } else { Write-Line "FOCUS $((Get-Process -Id $p -ErrorAction SilentlyContinue).ProcessName)" }; $script:last = $mine }
  $c = [Windows.Forms.Cursor]::Position; if ($c -ne $script:pos) { Write-Line "MOUSE $($c.X),$($c.Y)"; $script:pos = $c }
})
$t.Start(); [Windows.Forms.Application]::Run($f)
