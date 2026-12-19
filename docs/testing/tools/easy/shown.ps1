# Is the Conxa window minimized? Brings it back WITHOUT taking the focus. Prints shown | restored | minimized | none.
# -H <hwnd> checks another window (used to check this script).
param([long]$H)
if (-not $H) { $H = [long](Get-Process electron -ErrorAction SilentlyContinue | ? MainWindowHandle -ne 0 | select -First 1).MainWindowHandle }
if (-not $H) { 'none'; exit }
Add-Type -Name W -Namespace Qa -MemberDefinition '[DllImport("user32.dll")] public static extern bool IsIconic(System.IntPtr h); [DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int c);'
if (-not [Qa.W]::IsIconic([IntPtr]$H)) { 'shown'; exit }
[Qa.W]::ShowWindow([IntPtr]$H, 4) | Out-Null   # 4 = SW_SHOWNOACTIVATE
Start-Sleep -Milliseconds 800
if ([Qa.W]::IsIconic([IntPtr]$H)) { 'minimized' } else { 'restored' }
