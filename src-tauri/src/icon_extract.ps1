Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System; using System.Drawing; using System.Drawing.Imaging; using System.Runtime.InteropServices;
public static class BlIco {
  [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItemImageFactory { [PreserveSig] int GetImage(SZ size, int flags, out IntPtr hbm); }
  [StructLayout(LayoutKind.Sequential)] struct SZ { public int cx, cy; }
  [StructLayout(LayoutKind.Sequential)] struct BM { public int bmType, bmWidth, bmHeight, bmWidthBytes; public short bmPlanes, bmBitsPixel; public IntPtr bmBits; }
  [StructLayout(LayoutKind.Sequential)] struct BIH { public int biSize, biWidth, biHeight; public short biPlanes, biBitCount; public int biCompression, biSizeImage, biXPels, biYPels, biClrUsed, biClrImportant; }
  [StructLayout(LayoutKind.Sequential)] struct DIBS { public BM dsBm; public BIH dsBmih; public int b1, b2, b3; public IntPtr dsSection; public int dsOffset; }
  [DllImport("shell32.dll", CharSet=CharSet.Unicode, PreserveSig=false)] static extern void SHCreateItemFromParsingName(string p, IntPtr pbc, ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory f);
  [DllImport("gdi32.dll", EntryPoint="GetObjectW")] static extern int GetObject(IntPtr h, int n, ref DIBS ds);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr h);
  public static bool Save(string src, string dst, int px) {
    try {
      Guid g = new Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b");
      IShellItemImageFactory f; SHCreateItemFromParsingName(src, IntPtr.Zero, ref g, out f);
      SZ s; s.cx = px; s.cy = px; IntPtr h;
      if (f.GetImage(s, 0x4 | 0x1, out h) != 0 || h == IntPtr.Zero) return false;
      DIBS ds = new DIBS(); int got = GetObject(h, Marshal.SizeOf(typeof(DIBS)), ref ds); BM bm = ds.dsBm;
      bool bottomUp = got >= Marshal.SizeOf(typeof(DIBS)) && ds.dsBmih.biHeight > 0; // memoria de abajo hacia arriba
      if (bm.bmBitsPixel != 32 || bm.bmBits == IntPtr.Zero) { DeleteObject(h); return false; }
      using (Bitmap raw = new Bitmap(bm.bmWidth, bm.bmHeight, bm.bmWidthBytes, PixelFormat.Format32bppPArgb, bm.bmBits))
      using (Bitmap outp = new Bitmap(raw.Width, raw.Height, PixelFormat.Format32bppArgb)) {
        using (Graphics gr = Graphics.FromImage(outp)) { gr.Clear(Color.Transparent); gr.DrawImageUnscaled(raw, 0, 0); }
        if (bottomUp) outp.RotateFlip(RotateFlipType.RotateNoneFlipY);
        outp.Save(dst, ImageFormat.Png);
      }
      DeleteObject(h); return true;
    } catch { return false; }
  }
}
'@ -ReferencedAssemblies System.Drawing
if (-not [BlIco]::Save($env:BLANNN_SRC, $env:BLANNN_DST, 128)) { exit 2 }
