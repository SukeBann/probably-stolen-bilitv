# 深空破站：可能不会变质

<img src="Workshop/cat-tv.jpg" alt="三花猫趴在亮着黄绿色雪花屏的旧电视上" width="192">

谁不想在激情卖货时刷点破站的小视频呢？

《深空当铺：可能是偷的》的壁挂电视模组。点亮卷帘门右侧的屏幕就能逛哔哩哔哩首页、扫码登录和播放视频。开机后拖左上角移动，拉右下角缩放，在设置里可以恢复默认布局。完整功能和权限用途见[创意工坊介绍](Workshop/description.bbcode)。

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
