param([string]$Out, [int]$Seconds = 50)
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public class FG3 { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n); }
'@
"start $(Get-Date -Format o)" | Set-Content $Out
$last = ''
$end = (Get-Date).AddSeconds($Seconds)
while ((Get-Date) -lt $end) {
  $h = [FG3]::GetForegroundWindow(); $sb = New-Object Text.StringBuilder 120; [void][FG3]::GetWindowText($h, $sb, 120)
  $k = "$h|$($sb.ToString())"
  if ($k -ne $last) { "$(Get-Date -Format HH:mm:ss.fff) $k" | Add-Content $Out; $last = $k }
  Start-Sleep -Milliseconds 50
}
"end" | Add-Content $Out
