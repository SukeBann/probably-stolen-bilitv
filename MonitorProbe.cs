using System;
using Steamworks;
using UnityEngine;

/// <summary>为本次验证创建显示器，停用模组时一并移除。</summary>
public sealed class MonitorProbeMod : IMod
{
    private GameObject monitor;

    /// <summary>游戏在启用前传入模组信息，验证版本没有配置项。</summary>
    public void Init(ModManifest manifest) { }

    /// <summary>让验证入口在切换场景时仍能使用。</summary>
    public void OnEnable()
    {
        if (monitor == null)
        {
            monitor = new GameObject("DeepSpaceBilibiliProbe");
            UnityEngine.Object.DontDestroyOnLoad(monitor);
            monitor.AddComponent<MonitorProbe>();
        }
    }

    /// <summary>卸载时关闭本模组创建的显示器。</summary>
    public void OnDisable()
    {
        UnityEngine.Object.Destroy(monitor);
    }
}

/// <summary>在当铺墙上显示 Steam 网页纹理，并把同一区域的操作转交给浏览器。</summary>
public sealed class MonitorProbe : MonoBehaviour
{
    private const string HomeUrl = "https://www.bilibili.com/";
    private readonly MonitorWallPlacement placement = new MonitorWallPlacement();
    private readonly MonitorTexture pixels = new MonitorTexture();
    private readonly MonitorStandby standby = new MonitorStandby();
    private HHTMLBrowser browser = HHTMLBrowser.Invalid;
    private CallResult<HTML_BrowserReady_t> ready;
    private Callback<HTML_StartRequest_t> navigation;
    private Callback<HTML_NeedsPaint_t> paint;
    private Callback<HTML_FinishedRequest_t> loaded;
    private Callback<HTML_URLChanged_t> changed;
    private Callback<HTML_ChangedTitle_t> title;
    private string bundle;
    private string documentId;
    private string currentAddress;
    private int resetSequence;
    private bool waiting;
    private bool mounted;
    private bool hasPaint;
    private bool mouseHeld;
    private bool keyboardFocus;
    private bool background;
    private bool pointerInside;
    private float loadStarted;
    private float nextMount;
    private string status = "深空破站 · 点击开机";

    /// <summary>输入过滤、鼠标转发与绘制都使用同一个墙上位置。</summary>
    internal bool ContainsGuiPoint(Vector2 point)
    {
        return placement.Contains(point);
    }

    /// <summary>点进网页后接收键盘，点回店内或失去焦点即释放。</summary>
    internal bool HasKeyFocus { get { return keyboardFocus; } }

    private void Awake()
    {
        MonitorInput.Display = this;
        MonitorInput.Reset();
    }

    private void Update()
    {
        MonitorInput.Sample();
        bool visible = placement.IsVisible();
        if (browser == HHTMLBrowser.Invalid) { return; }
        if (background == visible)
        {
            background = !visible;
            SteamHTMLSurface.SetBackgroundMode(browser, background);
            if (background) { ReleaseInput(); }
        }
        if (!visible) { return; }
        if (!mounted && Time.unscaledTime >= nextMount && Time.unscaledTime - loadStarted < 24f)
        {
            TryMount();
        }

        Vector2 point = new Vector2(Input.mousePosition.x, Screen.height - Input.mousePosition.y);
        bool inside = ContainsGuiPoint(point);
        if (!inside && Input.GetMouseButtonDown(0)) { SetFocus(false); }
        // 游戏中 IMGUI 不保证分派 MouseMove，悬停抽屉也要在没有按键时收到移动。
        if (inside || mouseHeld) { MovePointer(point); }
        else if (pointerInside) { SteamHTMLSurface.MouseMove(browser, -1, -1); }
        pointerInside = inside;
    }

    private void SetFocus(bool focused)
    {
        if (keyboardFocus == focused) { return; }
        keyboardFocus = focused;
        if (browser != HHTMLBrowser.Invalid) { SteamHTMLSurface.SetKeyFocus(browser, focused); }
    }

    private void ReleaseInput()
    {
        if (browser != HHTMLBrowser.Invalid)
        {
            SteamHTMLSurface.MouseMove(browser, -1, -1);
            if (mouseHeld) { SteamHTMLSurface.MouseUp(browser, EHTMLMouseButton.eHTMLMouseButton_Left); }
        }
        mouseHeld = false;
        pointerInside = false;
        placement.CancelGrip();
        SetFocus(false);
        MonitorInput.Reset();
    }

    private void OnApplicationFocus(bool focused)
    {
        if (!focused) { ReleaseInput(); }
    }

    /// <summary>只在玩家开机时建立 Steam 浏览器并读取随模组发布的页面。</summary>
    private void Open()
    {
        if (bundle == null)
        {
            using (var stream = typeof(MonitorProbe).Assembly.GetManifestResourceStream("DeepSpaceBilibili.Surface.js"))
            {
                if (stream == null)
                {
                    status = "缺少显示器资源，请检查模组安装";
                    return;
                }
                using (var reader = new System.IO.StreamReader(stream)) { bundle = reader.ReadToEnd(); }
            }
        }
        if (browser != HHTMLBrowser.Invalid)
        {
            BeginPage();
            SteamHTMLSurface.LoadURL(browser, HomeUrl, null);
            return;
        }
        if (!SteamHTMLSurface.Init())
        {
            status = "Steam 网页服务未就绪 · 点击重试";
            return;
        }
        if (ready == null)
        {
            ready = CallResult<HTML_BrowserReady_t>.Create(OnReady);
            navigation = Callback<HTML_StartRequest_t>.Create(OnNavigation);
            paint = Callback<HTML_NeedsPaint_t>.Create(OnPaint);
            loaded = Callback<HTML_FinishedRequest_t>.Create(OnLoaded);
            changed = Callback<HTML_URLChanged_t>.Create(OnAddress);
            title = Callback<HTML_ChangedTitle_t>.Create(OnTitle);
        }
        var request = SteamHTMLSurface.CreateBrowser(null, null);
        if (request == SteamAPICall_t.Invalid)
        {
            status = "浏览器创建失败 · 点击重试";
            return;
        }
        waiting = true;
        loadStarted = Time.unscaledTime;
        status = "正在打开显示器…";
        ready.Set(request);
    }

    private void BeginPage()
    {
        mounted = false;
        hasPaint = false;
        documentId = null;
        resetSequence = 0;
        loadStarted = Time.unscaledTime;
        nextMount = loadStarted + 0.45f;
        placement.SetState(false, 0);
        status = "正在载入哔哩哔哩…";
    }

    private void OnReady(HTML_BrowserReady_t result, bool failed)
    {
        waiting = false;
        if (failed || result.unBrowserHandle == HHTMLBrowser.Invalid)
        {
            status = "浏览器创建失败 · 点击重试";
            return;
        }
        browser = result.unBrowserHandle;
        BeginPage();
        SteamHTMLSurface.SetSize(browser, MonitorTexture.Width, MonitorTexture.Height);
        SteamHTMLSurface.LoadURL(browser, HomeUrl, null);
        Debug.Log("[DeepSpaceBilibili] Steam browser ready");
    }

    private void OnNavigation(HTML_StartRequest_t request)
    {
        if (request.unBrowserHandle != browser) { return; }
        Uri address;
        bool allowed = Uri.TryCreate(request.pchURL, UriKind.Absolute, out address)
            && address.Scheme == Uri.UriSchemeHttps
            && (address.Host == "bilibili.com" || address.Host.EndsWith(".bilibili.com", StringComparison.OrdinalIgnoreCase));
        SteamHTMLSurface.AllowStartRequest(browser, allowed || request.pchURL == "about:blank");
    }

    private void OnAddress(HTML_URLChanged_t page)
    {
        if (page.unBrowserHandle != browser) { return; }
        if (currentAddress != page.pchURL || page.bNewNavigation)
        {
            currentAddress = page.pchURL;
            BeginPage();
        }
        TryMount();
    }

    private void OnLoaded(HTML_FinishedRequest_t page)
    {
        if (page.unBrowserHandle == browser) { TryMount(); }
    }

    private void TryMount()
    {
        // 页面重定向或脚本仍在创建 body 时可重试；脚本在精确匹配的顶层页面才创建 UI。
        nextMount = Time.unscaledTime + 2f;
        SteamHTMLSurface.ExecuteJavascript(browser, bundle);
    }

    private void OnTitle(HTML_ChangedTitle_t page)
    {
        if (page.unBrowserHandle != browser || string.IsNullOrEmpty(page.pchTitle)
            || page.pchTitle.Length > 80 || !page.pchTitle.StartsWith("DSB1|", StringComparison.Ordinal)) { return; }
        string[] parts = page.pchTitle.Split('|');
        int drawer;
        int seq;
        uint id;
        if (parts.Length != 5 || (parts[1] != "landscape" && parts[1] != "portrait")
            || !int.TryParse(parts[2], out drawer) || drawer < 0 || drawer > 2
            || !int.TryParse(parts[3], out seq) || seq < 0 || parts[4].Length != 8
            || !uint.TryParse(parts[4], System.Globalization.NumberStyles.HexNumber, null, out id)) { return; }
        if (documentId == parts[4] && seq > resetSequence) { placement.ResetPlacement(); }
        if (!mounted) { Debug.Log("[DeepSpaceBilibili] Wall UI mounted"); }
        mounted = true;
        documentId = parts[4];
        resetSequence = seq;
        placement.SetState(parts[1] == "portrait", drawer);
    }

    private void OnPaint(HTML_NeedsPaint_t frame)
    {
        if (frame.unBrowserHandle != browser || background) { return; }
        hasPaint = pixels.Copy(frame);
    }

    private void MovePointer(Vector2 point)
    {
        Rect area = placement.BrowserArea;
        int x = Mathf.FloorToInt((point.x - area.x) * MonitorTexture.Width / area.width);
        int y = Mathf.FloorToInt((point.y - area.y) * MonitorTexture.Height / area.height);
        SteamHTMLSurface.MouseMove(browser, x, y);
    }

    /// <summary>绘制开机入口与网页，并转发点击、滚轮和键盘输入。</summary>
    private void OnGUI()
    {
        if (!placement.IsVisible()) { return; }
        GUI.depth = -100;
        if (!mounted || !hasPaint)
        {
            bool stalled = (waiting || browser != HHTMLBrowser.Invalid) && Time.unscaledTime - loadStarted >= 24f;
            if (stalled) { status = "页面未就绪 · 点击重新载入"; }
            if (standby.Draw(placement.Frame, status, stalled || (!waiting && browser == HHTMLBrowser.Invalid)))
            {
                Open();
            }
            return;
        }
        if (Event.current.type == EventType.Repaint) { pixels.Draw(placement.BrowserArea); }
        Event input = Event.current;
        if (placement.HandleGrip(input)) { return; }
        if (keyboardFocus && input.isKey)
        {
            bool escape = input.keyCode == KeyCode.Escape;
            MonitorKeyboard.Forward(browser, input);
            if (escape) { SetFocus(false); }
            return;
        }
        if (!ContainsGuiPoint(input.mousePosition) && !mouseHeld) { return; }
        if (input.isMouse || input.type == EventType.ScrollWheel) { MovePointer(input.mousePosition); }
        if (input.type == EventType.MouseDown && input.button == 0)
        {
            SetFocus(true);
            SteamHTMLSurface.MouseDown(browser, EHTMLMouseButton.eHTMLMouseButton_Left);
            mouseHeld = true;
            input.Use();
        }
        else if (input.type == EventType.MouseUp && input.button == 0 && mouseHeld)
        {
            SteamHTMLSurface.MouseUp(browser, EHTMLMouseButton.eHTMLMouseButton_Left);
            mouseHeld = false;
            input.Use();
        }
        else if (input.type == EventType.ScrollWheel)
        {
            SteamHTMLSurface.MouseWheel(browser, Mathf.RoundToInt(-input.delta.y * 40f));
            input.Use();
        }
    }

    private void OnDestroy()
    {
        ReleaseInput();
        if (MonitorInput.Display == this) { MonitorInput.Display = null; }
        if (browser != HHTMLBrowser.Invalid) { SteamHTMLSurface.RemoveBrowser(browser); }
        if (ready != null)
        {
            ready.Dispose();
            navigation.Dispose();
            paint.Dispose();
            loaded.Dispose();
            changed.Dispose();
            title.Dispose();
        }
        pixels.Dispose();
    }
}
