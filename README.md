# 深空破站：可能不会变质

<img src="Workshop/cat-tv.jpg" alt="三花猫趴在亮着灰米色扫描线屏幕的旧电视上" width="192">

谁不想在空间站激情卖货时刷点破站的小视频呢？

卷帘门右边挂了台旧电视。等客时刷两条，客人来了按暂停，错过包袱往回倒 10 秒。竖屏视频可以把电视转过来看。要给 UP 主捧场，点赞、投币和收藏都藏在机壳左边的小抽屉里。

开机后拖**左上角**搬电视，拉**右下角**调大小。要翻猫海报后面的暗格就把电视挪开，设置里的「重置大小与位置」可以一键搬回去。

**登录与隐私**　登录凭据由本机 Steam 内置浏览器保管。本模组不会向作者或模组服务器上传任何用户数据，也没有遥测。登录、播放和账号互动会直接访问哔哩哔哩及其内容服务。游戏授权框提到好友，是因为网页和好友功能共享 Steam 权限分类。本模组使用网页接口，没有读取好友名单或聊天记录。

**装 Mod 也要验货。** 下载前核对作者和权限，留意冒充热门作品的病毒 Mod。遇到索要 Steam 验证码、要求关闭杀毒软件或另装启动器的，直接关掉。完整功能和权限说明见[工坊页面文案](Workshop/description.bbcode)。

## 构建与本地安装

Windows 需要已安装的 Steam 版《深空当铺》、PowerShell 7、带 Roslyn 的 .NET SDK 和 Node.js 24。构建使用游戏安装目录内的 Unity、Steamworks.NET 和模组加载器程序集。

```powershell
pwsh -File ./Build-Mod.ps1
```

脚本会查找 Steam 游戏库，也可以传入 `-GameDirectory` 指定游戏目录。构建会把网页打入 DLL，并调用游戏自带的模组扫描器。把生成的 `Package` 中两个文件放进游戏的 `Mods/DeepSpaceBilibiliProbe/`，在游戏「改装件」中启用，重启后进店。

## 准备创意工坊上传

构建完成后，在仓库根目录运行下列命令。

```powershell
pwsh -File ./Workshop/Prepare.ps1
```

它会把本机发布包路径、封面和页面正文写入 `Workshop/workshop.local.vdf`，首次默认为仅自己可见。进入 SteamCMD，输入 `login 你的Steam登录名` 并按提示完成登录，再输入 `workshop_build_item "VDF的完整路径"`。SteamCMD 成功后会把作品 ID 写回文件，后续更新保留该文件。改为公开后，将本地 VDF 的 `visibility` 同步为 `0`。再次运行准备脚本会保留已有作品 ID 和可见性。[Valve 创意工坊上传说明](https://partner.steamgames.com/doc/features/workshop/implementation#SteamCmd)

## 实现

`MonitorProbe.cs` 接入 Steam HTML Surface。`MonitorWallPlacement.cs` 负责店内摆放、拖动和缩放，`MonitorInput.cs` 负责让电视接收落在机身上的操作。`Offscreen/` 包含内嵌页面、播放控件和模拟账号互动测试。[Steam HTML Surface 接口](https://partner.steamgames.com/doc/api/ISteamHTMLSurface)
