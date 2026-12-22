# OS-level (trusted) input. Usage: osinput.ps1 click <physX> <physY> | move <x> <y> | type <text> | key <sendkeys>
# Coordinates are PHYSICAL screen pixels (process is DPI aware). Studio window must be foreground.
param([string]$op,[string]$a,[string]$b)
Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public class W { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h);
[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(System.IntPtr h, out int pid);
[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h,int c);
[DllImport("user32.dll")] public static extern void keybd_event(byte k,byte s,int f,int e);
[DllImport("user32.dll")] public static extern void mouse_event(int f,int x,int y,int d,int e); }
'@
[W]::SetProcessDPIAware() | Out-Null
Add-Type -AssemblyName System.Windows.Forms
# Safety: never type or click into another program. Anything but 'focus'/'move'/'ensure' needs a Studio window in front
# (its main window, or one of its own pop-ups such as an open select list).
if ($op -in 'click','ctrlclick','rclick','drag','type','key') {
  $fgPid=0; [W]::GetWindowThreadProcessId([W]::GetForegroundWindow(), [ref]$fgPid) | Out-Null
  $mine=@(Get-Process electron -ErrorAction SilentlyContinue | % { $_.Id })
  if ($mine -notcontains $fgPid) { Write-Output 'ABORT: Studio is not in front'; exit 3 }
}
switch ($op) {
 'ensure' { $h=(Get-Process electron | ? MainWindowHandle -ne 0 | select -First 1).MainWindowHandle; $fp=0; [W]::GetWindowThreadProcessId([W]::GetForegroundWindow(), [ref]$fp)|Out-Null; if (@(Get-Process electron | % { $_.Id }) -notcontains $fp) { [W]::ShowWindow($h,9)|Out-Null; [W]::keybd_event(0x12,0,0,0); [W]::SetForegroundWindow($h)|Out-Null; [W]::keybd_event(0x12,0,2,0); Start-Sleep -Milliseconds 400 } }
 'focus' { $h=(Get-Process electron | ? MainWindowHandle -ne 0 | select -First 1).MainWindowHandle; [W]::ShowWindow($h,9)|Out-Null; [W]::keybd_event(0x12,0,0,0); [W]::SetForegroundWindow($h)|Out-Null; [W]::keybd_event(0x12,0,2,0) }
 'move' { [W]::SetCursorPos([int]$a,[int]$b) | Out-Null }
 'click' { [W]::SetCursorPos([int]$a,[int]$b) | Out-Null; Start-Sleep -Milliseconds 150; [W]::mouse_event(2,0,0,0,0); Start-Sleep -Milliseconds 80; [W]::mouse_event(4,0,0,0,0) }
 'ctrlclick' { [W]::SetCursorPos([int]$a,[int]$b) | Out-Null; Start-Sleep -Milliseconds 150; [W]::keybd_event(0x11,0,0,0); try { [W]::mouse_event(2,0,0,0,0); Start-Sleep -Milliseconds 80; [W]::mouse_event(4,0,0,0,0); Start-Sleep -Milliseconds 120 } finally { [W]::keybd_event(0x11,0,2,0) } }
 'rclick' { [W]::SetCursorPos([int]$a,[int]$b) | Out-Null; Start-Sleep -Milliseconds 150; [W]::mouse_event(8,0,0,0,0); Start-Sleep -Milliseconds 80; [W]::mouse_event(16,0,0,0,0) }
 'drag' { [W]::SetCursorPos([int]$a,[int]$b) | Out-Null; Start-Sleep -Milliseconds 150; [W]::mouse_event(2,0,0,0,0); foreach($i in 1..8){ [W]::SetCursorPos([int]$a+30*$i,[int]$b+10*$i) | Out-Null; Start-Sleep -Milliseconds 40 }; [W]::mouse_event(4,0,0,0,0) }
 'type' { [System.Windows.Forms.SendKeys]::SendWait(($a -replace '([+^%~(){}\[\]])','{$1}')) }
 'key' { [System.Windows.Forms.SendKeys]::SendWait($a) }
}
