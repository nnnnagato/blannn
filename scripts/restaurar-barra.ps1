# Devuelve la barra de tareas de Windows a su estado normal (por si blannn se cerró mal).
$sig = @'
using System;
using System.Runtime.InteropServices;
public static class Tb {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int l, t, r, b; }
  [StructLayout(LayoutKind.Sequential)] public struct APPBARDATA { public uint cb; public IntPtr hWnd; public uint msg; public uint edge; public RECT rc; public IntPtr lp; }
  [DllImport("shell32.dll")] public static extern UIntPtr SHAppBarMessage(uint m, ref APPBARDATA d);
  [DllImport("user32.dll")] public static extern IntPtr FindWindow(string c, string n);
  [DllImport("user32.dll")] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string n);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
}
'@
Add-Type -TypeDefinition $sig
$main = [Tb]::FindWindow("Shell_TrayWnd", $null)
$d = New-Object Tb+APPBARDATA
$d.cb = [uint32][Runtime.InteropServices.Marshal]::SizeOf($d)
$d.hWnd = $main
$d.lp = [IntPtr]0          # sin ocultar automáticamente
[void][Tb]::SHAppBarMessage(10, [ref]$d)   # ABM_SETSTATE
[void][Tb]::ShowWindow($main, 8)
$prev = [IntPtr]::Zero
while ($true) {
  $h = [Tb]::FindWindowEx([IntPtr]::Zero, $prev, "Shell_SecondaryTrayWnd", $null)
  if ($h -eq [IntPtr]::Zero) { break }
  [void][Tb]::ShowWindow($h, 8); $prev = $h
}
Remove-Item "$env:APPDATA\blannn\taskbar-restore.flag" -ErrorAction SilentlyContinue
Write-Host "Listo: la barra de tareas de Windows fue restaurada."
