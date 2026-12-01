using UnityEngine;

/// <summary>一台壁挂显示器在当前 GUI 中的投影。绘图和点击共用这些矩形，机壳以外只占实际露出的抽屉。</summary>
internal struct MonitorWallLayout
{
    internal const float DrawerWidth = 87f;
    private const float HandleWidth = 17f;
    private const float TrayWidth = DrawerWidth - HandleWidth;

    internal Rect Frame;
    internal Rect BrowserArea;
    internal Rect DrawerHandle;
    internal Rect DrawerBody;
    internal Rect MoveGrip;
    internal Rect ResizeGrip;
    internal float PixelScale;

    /// <summary>将 760×640 浏览器中的 CSS 像素投到游戏窗口。抽屉伸出比例从收拢的 0 到全开的 1。</summary>
    internal static MonitorWallLayout Fit(Vector2 viewport, bool portrait, Vector2 center, float scale, bool drawerVisible, float drawerFraction)
    {
        float width = portrait ? 304f : 456f;
        float height = portrait ? 456f : 304f;
        float maximum = Mathf.Min(viewport.x / (width + DrawerWidth), viewport.y / height);
        scale = Mathf.Clamp(scale, 0f, maximum);
        center.x = Mathf.Clamp(center.x, (width * 0.5f + DrawerWidth) * scale, viewport.x - width * 0.5f * scale);
        center.y = Mathf.Clamp(center.y, height * 0.5f * scale, viewport.y - height * 0.5f * scale);
        Rect frame = new Rect(center.x - width * scale * 0.5f, center.y - height * scale * 0.5f, width * scale, height * scale);
        var layout = new MonitorWallLayout();
        layout.PixelScale = scale;
        layout.Frame = frame;
        layout.BrowserArea = new Rect(center.x - 380f * scale, center.y - 320f * scale, 760f * scale, 640f * scale);
        layout.MoveGrip = new Rect(frame.x + scale, frame.y + scale, 23f * scale, 23f * scale);
        layout.ResizeGrip = new Rect(frame.xMax - 24f * scale, frame.yMax - 24f * scale, 23f * scale, 23f * scale);
        if (drawerVisible)
        {
            float bodyWidth = TrayWidth * Mathf.Clamp01(drawerFraction) * scale;
            layout.DrawerBody = new Rect(frame.x - bodyWidth, center.y - 50.5f * scale, bodyWidth, 101f * scale);
            layout.DrawerHandle = new Rect(layout.DrawerBody.x - HandleWidth * scale, center.y - 23.5f * scale, HandleWidth * scale, 47f * scale);
        }
        return layout;
    }

    /// <summary>矩形之间的空角仍属于原游戏，便于点击墙面。</summary>
    internal bool Contains(Vector2 point)
    {
        return Frame.Contains(point) || DrawerHandle.Contains(point) || DrawerBody.Contains(point);
    }
}
