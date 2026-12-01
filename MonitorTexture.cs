using System;
using Unity.Collections;
using UnityEngine;
using Steamworks;

/// <summary>把 Steam 提供的顶朝下 BGRA 帧贴在游戏墙面上，只抠除机壳外部的底色。</summary>
internal sealed class MonitorTexture
{
    internal const int Width = 760;
    internal const int Height = 640;
    private const uint WallColor = 0x01fe03;
    private Texture2D texture;

    /// <summary>在 Steam 交还像素指针前拷贝内容，普通网页的过渡白屏不送去绘制。</summary>
    internal bool Copy(HTML_NeedsPaint_t frame)
    {
        if (frame.pBGRA == IntPtr.Zero || frame.unWide != Width || frame.unTall != Height)
        {
            return false;
        }
        if (texture == null)
        {
            texture = new Texture2D(Width, Height, TextureFormat.BGRA32, false);
            texture.wrapMode = TextureWrapMode.Clamp;
        }
        texture.LoadRawTextureData(frame.pBGRA, Width * Height * 4);
        NativeArray<uint> pixels = texture.GetRawTextureData<uint>();
        if (!IsWall(pixels[0]) || !IsWall(pixels[pixels.Length - 1]))
        {
            return false;
        }
        for (int row = 0; row < Height; row++)
        {
            int left = row * Width;
            int right = left + Width - 1;
            while (left <= right && IsWall(pixels[left]))
            {
                pixels[left++] = 0;
            }
            while (right >= left && IsWall(pixels[right]))
            {
                pixels[right--] = 0;
            }
        }
        texture.Apply(false, false);
        return true;
    }

    private static bool IsWall(uint color)
    {
        return (color & 0xffffffu) == WallColor || (color >> 24) == 0;
    }

    /// <summary>网页和 Unity 纹理的纵轴相反，图像只在这里翻一次。</summary>
    internal void Draw(Rect target)
    {
        GUI.DrawTextureWithTexCoords(target, texture, new Rect(0, 1, 1, -1), true);
    }

    /// <summary>停用模组时释放 Unity 纹理。</summary>
    internal void Dispose()
    {
        if (texture != null)
        {
            UnityEngine.Object.Destroy(texture);
        }
    }
}
