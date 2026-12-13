using System.Runtime.InteropServices;

namespace TimeForGrowth.Desktop;

[StructLayout(LayoutKind.Sequential)]
internal struct WindowBounds
{
    internal int Left;
    internal int Top;
    internal int Right;
    internal int Bottom;
}

internal static class WindowsNativeMethods
{
    internal const int GwlStyle = -16;
    internal const int WsChild = 0x40000000;
    internal const int WsPopup = unchecked((int)0x80000000);
    internal const int WsClipSiblings = 0x04000000;
    internal const uint WmClose = 0x0010;
    internal const uint SwpNoActivate = 0x0010;
    internal const uint SwpFrameChanged = 0x0020;
    internal const uint SwpShowWindow = 0x0040;
    internal const uint SwpHideWindow = 0x0080;
    internal static readonly nint HwndTop = new(0);

    [DllImport("user32.dll", SetLastError = true)]
    internal static extern nint SetParent(nint child, nint newParent);

    [DllImport("user32.dll", SetLastError = true)]
    internal static extern nint GetParent(nint window);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool GetWindowRect(nint window, out WindowBounds bounds);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW", SetLastError = true)]
    private static extern nint GetWindowLongPtr64(nint window, int index);

    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW", SetLastError = true)]
    private static extern nint SetWindowLongPtr64(nint window, int index, nint value);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongW", SetLastError = true)]
    private static extern int GetWindowLong32(nint window, int index);

    [DllImport("user32.dll", EntryPoint = "SetWindowLongW", SetLastError = true)]
    private static extern int SetWindowLong32(nint window, int index, int value);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool SetWindowPos(
        nint window,
        nint insertAfter,
        int x,
        int y,
        int width,
        int height,
        uint flags);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool PostMessage(nint window, uint message, nint wParam, nint lParam);

    [DllImport("user32.dll")]
    internal static extern nint SetFocus(nint window);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    internal static extern bool SetForegroundWindow(nint window);

    internal static nint GetWindowStyle(nint window) =>
        IntPtr.Size == 8
            ? GetWindowLongPtr64(window, GwlStyle)
            : new nint(GetWindowLong32(window, GwlStyle));

    internal static void SetWindowStyle(nint window, nint style)
    {
        if (IntPtr.Size == 8)
            SetWindowLongPtr64(window, GwlStyle, style);
        else
            SetWindowLong32(window, GwlStyle, style.ToInt32());
    }
}
