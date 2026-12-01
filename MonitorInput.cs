using System.Collections.Generic;
using HarmonyLib;
using UnityEngine;
using UnityEngine.EventSystems;

/// <summary>每个鼠标键在按下时决定归谁，拖出边界和松开的那一帧仍交给原主人。</summary>
internal sealed class MonitorGesture
{
    internal int Captured { get; private set; }
    internal int Released { get; private set; }
    internal int Outside { get; private set; }

    internal void Sample(bool inside, int pressed, int released, int held)
    {
        int previous = Captured;
        int started = inside ? pressed : 0;
        Released = (previous | started) & released;
        Captured = (previous | started) & held;
        Outside = (held | released) & ~(Captured | Released);
    }
}

/// <summary>网页和柜台共用这一个命中区域。在游戏的输入回调和绘图之间按帧复用采样。</summary>
internal static class MonitorInput
{
    internal static MonitorProbe Display;
    private static MonitorGesture gesture = new MonitorGesture();
    private static int sampledFrame = -1;

    internal static void Reset()
    {
        gesture = new MonitorGesture();
        sampledFrame = -1;
    }

    internal static void Sample()
    {
        if (Display == null || sampledFrame == Time.frameCount)
        {
            return;
        }
        sampledFrame = Time.frameCount;
        int pressed = 0;
        int released = 0;
        int held = 0;
        for (int button = 0; button < 3; button++)
        {
            int bit = 1 << button;
            if (Input.GetMouseButtonDown(button))
            {
                pressed |= bit;
            }
            if (Input.GetMouseButtonUp(button))
            {
                released |= bit;
            }
            if (Input.GetMouseButton(button))
            {
                held |= bit;
            }
        }
        gesture.Sample(Contains(Input.mousePosition), pressed, released, held);
    }

    private static bool Contains(Vector2 position)
    {
        return Display != null && Display.ContainsGuiPoint(new Vector2(position.x, Screen.height - position.y));
    }

    internal static int OwnedButtons
    {
        get
        {
            Sample();
            return Display == null ? 0 : gesture.Captured | gesture.Released;
        }
    }

    internal static bool BlocksAt(Vector2 position)
    {
        return OwnedButtons != 0 || (gesture.Outside == 0 && Contains(position));
    }
}

/// <summary>柜台的自定义命中查询会遍历全部结果，因此在显示器操作期间排除背后的物体。</summary>
[HarmonyPatch(typeof(EventSystem), nameof(EventSystem.RaycastAll))]
internal static class MonitorRaycasts
{
    private static void Postfix(PointerEventData eventData, List<RaycastResult> raycastResults)
    {
        if (eventData.pointerId < 0 && MonitorInput.BlocksAt(eventData.position))
        {
            raycastResults.Clear();
        }
    }
}

/// <summary>柜台还会轮询物理按键，只从这次分发中移除显示器拥有的鼠标键。</summary>
[HarmonyPatch(typeof(InputActionManager), "UpdateKeys")]
internal static class MonitorGameButtons
{
    private static readonly List<KeyCode> keyboard = new List<KeyCode>();

    private static void RemoveBrowserKeys(ISet<KeyCode> keys)
    {
        foreach (KeyCode key in keys)
        {
            if (key < KeyCode.Mouse0) { keyboard.Add(key); }
        }
        foreach (KeyCode key in keyboard) { keys.Remove(key); }
        keyboard.Clear();
    }

    private static void Postfix(ISet<KeyCode> ___tempKeysPressed, ISet<KeyCode> ___tempKeysReleased)
    {
        if (MonitorInput.Display != null && MonitorInput.Display.HasKeyFocus)
        {
            RemoveBrowserKeys(___tempKeysPressed);
            RemoveBrowserKeys(___tempKeysReleased);
        }
        int owned = MonitorInput.OwnedButtons;
        for (int button = 0; owned != 0; button++, owned >>= 1)
        {
            if ((owned & 1) == 0)
            {
                continue;
            }
            var key = (KeyCode)((int)KeyCode.Mouse0 + button);
            ___tempKeysPressed.Remove(key);
            ___tempKeysReleased.Remove(key);
        }
    }
}

/// <summary>滚轮落在网页上时，由网页处理。</summary>
[HarmonyPatch(typeof(InputActionHandler), "UpdateMouseScroll")]
internal static class MonitorGameScroll
{
    private static bool Prefix()
    {
        return !MonitorInput.BlocksAt(Input.mousePosition);
    }
}

/// <summary>这些店内工具直接轮询鼠标，绕开了普通交互分发。</summary>
[HarmonyPatch(typeof(StoreUIManager), "ToggleMagnifyZoom")]
internal static class MonitorMagnifierInput
{
    private static bool Prefix()
    {
        return MonitorInput.OwnedButtons == 0;
    }
}

/// <summary>打开射击工具时，点击视频不能向店内开枪或触发右键退出。</summary>
[HarmonyPatch(typeof(Arm), "Update")]
internal static class MonitorArmInput
{
    private static bool Prefix()
    {
        return MonitorInput.OwnedButtons == 0;
    }
}

/// <summary>原版选中和下令的逻辑也直接读取实体鼠标。</summary>
[HarmonyPatch(typeof(RTSController), "Update")]
internal static class MonitorOrderInput
{
    private static bool Prefix()
    {
        return MonitorInput.OwnedButtons == 0;
    }
}

/// <summary>在网页上拖动进度条时，背后的刮层不接收笔画。</summary>
[HarmonyPatch(typeof(ScratchInput), "Update")]
internal static class MonitorScratchInput
{
    private static bool Prefix()
    {
        return MonitorInput.OwnedButtons == 0;
    }
}
