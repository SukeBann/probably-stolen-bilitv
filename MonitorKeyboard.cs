using Steamworks;
using UnityEngine;

/// <summary>把 Unity 编辑按键和实际输入的文字交给 Steam 浏览器，供登录表单使用。</summary>
internal static class MonitorKeyboard
{
    internal static void Forward(HHTMLBrowser browser, Event input)
    {
        EHTMLKeyModifiers modifiers = EHTMLKeyModifiers.k_eHTMLKeyModifier_None;
        if (input.shift) { modifiers |= EHTMLKeyModifiers.k_eHTMLKeyModifier_ShiftDown; }
        if (input.control) { modifiers |= EHTMLKeyModifiers.k_eHTMLKeyModifier_CtrlDown; }
        if (input.alt) { modifiers |= EHTMLKeyModifiers.k_eHTMLKeyModifier_AltDown; }
        uint key = VirtualKey(input.keyCode);
        if (input.type == EventType.KeyDown)
        {
            if (input.control && input.keyCode == KeyCode.V)
            {
                SteamHTMLSurface.PasteFromClipboard(browser);
            }
            else
            {
                if (key != 0)
                {
                    SteamHTMLSurface.KeyDown(browser, key, modifiers, false);
                }
                if (!input.control && !input.alt && input.character >= ' ')
                {
                    SteamHTMLSurface.KeyChar(browser, input.character, modifiers);
                }
            }
        }
        else if (key != 0)
        {
            SteamHTMLSurface.KeyUp(browser, key, modifiers);
        }
        input.Use();
    }

    private static uint VirtualKey(KeyCode key)
    {
        if (key >= KeyCode.A && key <= KeyCode.Z) { return (uint)((int)key - (int)KeyCode.A + 65); }
        if (key >= KeyCode.Alpha0 && key <= KeyCode.Alpha9) { return (uint)key; }
        switch (key)
        {
            case KeyCode.Backspace: return 8;
            case KeyCode.Tab: return 9;
            case KeyCode.Return:
            case KeyCode.KeypadEnter: return 13;
            case KeyCode.Escape: return 27;
            case KeyCode.Space: return 32;
            case KeyCode.PageUp: return 33;
            case KeyCode.PageDown: return 34;
            case KeyCode.End: return 35;
            case KeyCode.Home: return 36;
            case KeyCode.LeftArrow: return 37;
            case KeyCode.UpArrow: return 38;
            case KeyCode.RightArrow: return 39;
            case KeyCode.DownArrow: return 40;
            case KeyCode.Delete: return 46;
            default: return 0;
        }
    }
}
