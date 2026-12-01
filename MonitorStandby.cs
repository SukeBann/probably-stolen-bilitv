using UnityEngine;

/// <summary>浏览器创建前也在同一墙位绘出待机屏。点击一次才连接网站。</summary>
internal sealed class MonitorStandby
{
    private GUIStyle caption;

    internal bool Draw(Rect frame, string status, bool clickable)
    {
        if (Event.current.type == EventType.Repaint)
        {
            Fill(frame, new Color32(64, 57, 61, 255));
            Fill(Part(frame, .012f, .018f, .976f, .95f), new Color32(144, 136, 122, 255));
            Fill(Part(frame, .039f, .046f, .922f, .814f), new Color32(74, 66, 68, 255));
            Rect glass = Part(frame, .059f, .075f, .882f, .742f);
            Fill(glass, new Color32(42, 47, 45, 255));
            Fill(Part(frame, .065f, .87f, .779f, .05f), new Color32(97, 91, 82, 255));
            Fill(Part(frame, .88f, .865f, .046f, .05f), new Color32(217, 169, 97, 255));
            if (caption == null)
            {
                caption = new GUIStyle(GUI.skin.label);
                caption.alignment = TextAnchor.MiddleCenter;
                caption.normal.textColor = new Color32(224, 207, 164, 255);
                caption.wordWrap = true;
            }
            caption.fontSize = Mathf.Max(10, Mathf.RoundToInt(frame.width * .044f));
            GUI.Label(glass, status, caption);
        }
        return clickable && GUI.Button(frame, GUIContent.none, GUIStyle.none);
    }

    private static Rect Part(Rect frame, float x, float y, float width, float height)
    {
        return new Rect(frame.x + frame.width * x, frame.y + frame.height * y, frame.width * width, frame.height * height);
    }

    private static void Fill(Rect rect, Color color)
    {
        Color previous = GUI.color;
        GUI.color = color;
        GUI.DrawTexture(rect, Texture2D.whiteTexture);
        GUI.color = previous;
    }
}
