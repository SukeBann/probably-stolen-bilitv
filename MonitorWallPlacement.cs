using System.Globalization;
using UnityEngine;

/// <summary>管理店内墙面的显示器、手柄和用户布局。</summary>
internal sealed class MonitorWallPlacement
{
    private const string Preference = "DeepSpaceBilibili.WallPlacement.v1";
    private const float SlideSeconds = 0.175f;
    private bool portrait;
    private int drawer;
    private float slideFrom;
    private float slideStarted;
    private bool preferenceRead;
    private bool customized;
    private Vector2 savedCenter;
    private float savedScale;
    private bool dragging;
    private bool resizing;
    private Vector2 pointerStart;
    private MonitorWallLayout dragStart;
    private MonitorWallLayout dragLayout;

    private int measuredFrame = -1;
    private int measuredWidth;
    private int measuredHeight;
    private MonitorWallLayout layout;
    private bool visible;

    /// <summary>包括物理按键在内的机身。尚未开机时也使用同一个矩形。</summary>
    internal Rect Frame { get { return CurrentLayout().Frame; } }

    /// <summary>整幅网页画布的投影，用来换算贴图采样坐标和网页鼠标位置。</summary>
    internal Rect BrowserArea { get { return CurrentLayout().BrowserArea; } }

    /// <summary>机身外侧当前露出的抽屉拉手；隐藏时宽高为零。</summary>
    internal Rect DrawerHandleArea { get { return CurrentLayout().DrawerHandle; } }

    /// <summary>机身外侧当前露出的三键面板，折叠时宽度为零。</summary>
    internal Rect DrawerBodyArea { get { return CurrentLayout().DrawerBody; } }

    /// <summary>参考墙面在窗口中按比例居中；宽屏额外空间不会改变默认墙位。</summary>
    private static float ReferenceScale
    {
        get { return Mathf.Min(Screen.width / 3840f, Screen.height / 2160f); }
    }

    /// <summary>网页上报方向与抽屉，0 隐藏，1 折叠，2 展开。切换方向会取消尚未放下的拖动。</summary>
    internal void SetState(bool portrait, int drawer)
    {
        drawer = Mathf.Clamp(drawer, 0, 2);
        if (this.portrait == portrait && this.drawer == drawer)
        {
            return;
        }
        if (this.portrait != portrait)
        {
            CancelGrip();
            this.portrait = portrait;
        }
        if (this.drawer != drawer)
        {
            slideFrom = this.drawer == 0 || drawer == 0 ? (drawer == 2 ? 1f : 0f) : DrawerFraction();
            slideStarted = Time.unscaledTime;
            this.drawer = drawer;
        }
        measuredFrame = -1;
    }

    /// <summary>在店内时才显示电视并接收输入。</summary>
    internal bool IsVisible()
    {
        Refresh();
        return visible;
    }

    /// <summary>游戏和网页的点击判断共用机身、抽屉拉手和伸出面板的并集。</summary>
    internal bool Contains(Vector2 guiPoint)
    {
        return IsVisible() && layout.Contains(guiPoint);
    }

    /// <summary>读几何的调用方共用同一帧的场景投影。</summary>
    private MonitorWallLayout CurrentLayout()
    {
        Refresh();
        return layout;
    }

    /// <summary>把玩家请求的中心及倍率限制在当前窗口可放下的位置。</summary>
    private MonitorWallLayout Project(Vector2 center, float scale)
    {
        return MonitorWallLayout.Fit(new Vector2(Screen.width, Screen.height), portrait, center, scale, drawer != 0, DrawerFraction());
    }

    /// <summary>跟随网页拉片的收放动画，让命中和裁切都按露出的宽度变化。</summary>
    private float DrawerFraction()
    {
        float target = drawer == 2 ? 1f : 0f;
        float elapsed = Mathf.Clamp01((Time.unscaledTime - slideStarted) / SlideSeconds);
        if (elapsed >= 1f || slideFrom == target)
        {
            return target;
        }
        if (elapsed <= 0f)
        {
            return slideFrom;
        }
        // CSS ease-out 的横轴控制点为 0 和 0.58；同一条曲线用于确定实际露出的宽度。
        float low = 0f;
        float high = 1f;
        for (int iteration = 0; iteration < 9; iteration++)
        {
            float parameter = (low + high) * 0.5f;
            float horizontal = parameter * parameter * (1.74f - 0.74f * parameter);
            if (horizontal < elapsed)
            {
                low = parameter;
            }
            else
            {
                high = parameter;
            }
        }
        float position = (low + high) * 0.5f;
        return Mathf.Lerp(slideFrom, target, position * position * (3f - 2f * position));
    }

    /// <summary>默认机身完整放进红框，并给下方原版终端留空间。</summary>
    private MonitorWallLayout DefaultLayout()
    {
        // 玩家圈出的 4K 墙面位于 (2588,0)，456×266。两种方向都靠这个中心贴墙。
        float reference = ReferenceScale;
        Vector2 center = new Vector2(Screen.width * 0.5f + 896f * reference, Screen.height * 0.5f - 947f * reference);
        return Project(center, reference * 266f / (portrait ? 456f : 304f));
    }

    /// <summary>按玩家拖动或保存的位置摆放电视，机身与抽屉共用同一帧的布局。</summary>
    private void Refresh()
    {
        if (measuredFrame == Time.frameCount && measuredWidth == Screen.width && measuredHeight == Screen.height)
        {
            return;
        }
        EmporiumEntry shop = EmporiumEntry.Instance;
        visible = shop != null && (shop.storePhysical == null || shop.storePhysical.activeInHierarchy);
        if (!visible || measuredWidth != Screen.width || measuredHeight != Screen.height)
        {
            dragging = false;
        }
        measuredFrame = Time.frameCount;
        measuredWidth = Screen.width;
        measuredHeight = Screen.height;
        if (!visible)
        {
            return;
        }
        ReadPreference();
        if (dragging)
        {
            layout = Project(dragLayout.Frame.center, dragLayout.PixelScale);
        }
        else if (customized)
        {
            Vector2 center = new Vector2(savedCenter.x * Screen.width, savedCenter.y * Screen.height);
            layout = Project(center, savedScale * ReferenceScale);
        }
        else
        {
            layout = DefaultLayout();
        }
    }

    /// <summary>在网页输入之前调用。手柄移动整台，右下手柄按对角线等比缩放；松开才提交。</summary>
    internal bool HandleGrip(Event input)
    {
        if (!IsVisible())
        {
            return false;
        }
        if (input.type == EventType.MouseDown && input.button == 0 && !dragging)
        {
            resizing = layout.ResizeGrip.Contains(input.mousePosition);
            if (!resizing && !layout.MoveGrip.Contains(input.mousePosition))
            {
                return false;
            }
            dragStart = layout;
            dragLayout = layout;
            pointerStart = input.mousePosition;
            dragging = true;
            input.Use();
            return true;
        }
        if (!dragging)
        {
            return false;
        }
        if (input.type == EventType.Ignore || input.type == EventType.MouseLeaveWindow)
        {
            CancelGrip();
            return true;
        }
        bool released = input.rawType == EventType.MouseUp && input.button == 0;
        if (input.type != EventType.MouseDrag && !released)
        {
            return false;
        }
        Vector2 delta = input.mousePosition - pointerStart;
        dragLayout = DragTo(delta);
        if (released)
        {
            dragging = false;
            if (dragLayout.Frame != dragStart.Frame)
            {
                SavePreference(dragLayout);
            }
        }
        measuredFrame = -1;
        if (input.type != EventType.Used)
        {
            input.Use();
        }
        return true;
    }

    /// <summary>从按下的位置计算当前结果；缩放时左上角固定，按对角线投影指针位移。</summary>
    private MonitorWallLayout DragTo(Vector2 delta)
    {
        Rect frame = dragStart.Frame;
        if (!resizing)
        {
            return Project(frame.center + delta, dragStart.PixelScale);
        }
        Vector2 size = frame.size / dragStart.PixelScale;
        float scaleChange = Vector2.Dot(delta, size) / size.sqrMagnitude;
        float maximum = Mathf.Min((Screen.width - frame.x) / size.x, (Screen.height - frame.y) / size.y);
        maximum = Mathf.Min(maximum, frame.x / MonitorWallLayout.DrawerWidth);
        float minimum = Mathf.Min(0.55f * ReferenceScale, maximum);
        float scale = Mathf.Clamp(dragStart.PixelScale + scaleChange, minimum, maximum);
        return Project(frame.position + size * (scale * 0.5f), scale);
    }

    /// <summary>失焦、离开店铺或隐藏窗口时取消未松开的操作，保留上次已提交的位置。</summary>
    internal void CancelGrip()
    {
        dragging = false;
        measuredFrame = -1;
    }

    /// <summary>清除当前用户对机身位置与尺寸的修改，回到店内默认墙位。</summary>
    internal void ResetPlacement()
    {
        CancelGrip();
        preferenceRead = true;
        customized = false;
        PlayerPrefs.DeleteKey(Preference);
        PlayerPrefs.Save();
    }

    /// <summary>主线程首次取坐标时才读用户设置，损坏值按默认墙位处理。</summary>
    private void ReadPreference()
    {
        if (preferenceRead)
        {
            return;
        }
        preferenceRead = true;
        string[] values = PlayerPrefs.GetString(Preference, "").Split('|');
        float horizontal;
        float vertical;
        float scale;
        if (values.Length == 3 && float.TryParse(values[0], NumberStyles.Float, CultureInfo.InvariantCulture, out horizontal) &&
            float.TryParse(values[1], NumberStyles.Float, CultureInfo.InvariantCulture, out vertical) &&
            float.TryParse(values[2], NumberStyles.Float, CultureInfo.InvariantCulture, out scale) &&
            horizontal >= 0f && horizontal <= 1f && vertical >= 0f && vertical <= 1f && scale > 0f && !float.IsInfinity(scale))
        {
            savedCenter = new Vector2(horizontal, vertical);
            savedScale = scale;
            customized = true;
        }
    }

    /// <summary>中心按窗口比例、倍率按 4K 基准存入同一个模组键，分辨率变化后可重新投影。</summary>
    private void SavePreference(MonitorWallLayout placed)
    {
        customized = true;
        savedCenter = new Vector2(placed.Frame.center.x / Screen.width, placed.Frame.center.y / Screen.height);
        savedScale = placed.PixelScale / ReferenceScale;
        string value = string.Format(CultureInfo.InvariantCulture, "{0:R}|{1:R}|{2:R}", savedCenter.x, savedCenter.y, savedScale);
        PlayerPrefs.SetString(Preference, value);
        PlayerPrefs.Save();
    }
}
