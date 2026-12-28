"use client";

// iOS 26 Liquid Glass 输入框玻璃。
// Chrome/Chromium（非 Mac）：SVG backdrop-filter + 物理位移折射（见 ./liquid-glass.ts），
//   折射背后实时滚动的 DOM 内容——这是 web 上唯一「免费折射真实 backdrop」的技术。
// Mac / Safari / Firefox：这些引擎上 backdrop-filter: url(#svg) 会与元素错位（见 issue #1），
//   一律回退到 CSS 假倒角磨砂玻璃（--fallback），观感贴近 iOS，但非真折射。
import React, { useEffect, useRef, useState, useId } from "react";
import { isWebkitSafari, isFirefox, isMacOS } from "@/lib/env/platform";
import {
  SURFACE_FNS,
  refractionProfile,
  maxDisplacement,
  buildDisplacementMap,
  buildSpecularMap,
} from "./liquid-glass";
import "./GlassSurface.css";

export interface GlassSurfaceProps {
  children?: React.ReactNode;
  width?: number | string;
  height?: number | string;
  borderRadius?: number;
  /** 玻璃厚度：越大边缘折射位移越强 */
  glassThickness?: number;
  /** 倒角带宽度（px），会被 borderRadius-1 与半高夹住 */
  bezelWidth?: number;
  /** 折射率：1=无折射，越大边缘弯折越强（细药丸上别太极端） */
  ior?: number;
  /** 位移强度总缩放（在物理位移量基础上再乘） */
  scaleRatio?: number;
  /** 折射前对源做的高斯模糊（小值即可，越大越糊） */
  blur?: number;
  /** 高光透明度 0..1 */
  specularOpacity?: number;
  /** 高光饱和度增益（纯黑白 UI 用 1 即可） */
  specularSaturation?: number;
  /** 背后内容饱和度（backdrop saturate） */
  saturation?: number;
  /** tint 底色 "r, g, b" */
  tint?: string;
  /** tint 不透明度 0..1 */
  tintOpacity?: number;
  /** 内阴影（包边高光）颜色 */
  innerShadowColor?: string;
  /** 内阴影模糊 px */
  innerShadowBlur?: number;
  /** 内阴影 spread px（负值内收成一圈亮边） */
  innerShadowSpread?: number;
  /** 外投影模糊 px */
  outerShadowBlur?: number;
  className?: string;
  style?: React.CSSProperties;
}

const GlassSurface: React.FC<GlassSurfaceProps> = ({
  children,
  width = 200,
  height = 56,
  borderRadius = 28,
  glassThickness = 22,
  bezelWidth = 16,
  ior = 1.45,
  scaleRatio = 1,
  blur = 0.4,
  specularOpacity = 0.55,
  specularSaturation = 1,
  saturation = 1,
  tint = "255, 255, 255",
  tintOpacity = 0.05,
  innerShadowColor = "rgba(255, 255, 255, 0.5)",
  innerShadowBlur = 10,
  innerShadowSpread = -3,
  outerShadowBlur = 20,
  className = "",
  style = {},
}) => {
  const id = useId();
  const filterId = `liquid-glass-${id}`;

  const [svgSupported, setSvgSupported] = useState<boolean>(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const dispImageRef = useRef<SVGFEImageElement>(null);
  const specImageRef = useRef<SVGFEImageElement>(null);
  const dispMapRef = useRef<SVGFEDisplacementMapElement>(null);

  // 依据实测尺寸重建位移图 / 高光图，并同步 feDisplacementMap 的 scale。
  const rebuildFilter = () => {
    const rect = containerRef.current?.getBoundingClientRect();
    const w = Math.round(rect?.width || 0);
    const h = Math.round(rect?.height || 0);
    if (w < 2 || h < 2) return;

    const clampedBezel = Math.min(bezelWidth, borderRadius - 1, Math.min(w, h) / 2 - 1);
    const profile = refractionProfile(glassThickness, clampedBezel, SURFACE_FNS.convexSquircle, ior);
    const maxDisp = maxDisplacement(profile);

    dispImageRef.current?.setAttribute(
      "href",
      buildDisplacementMap(w, h, borderRadius, clampedBezel, profile, maxDisp),
    );
    specImageRef.current?.setAttribute(
      "href",
      buildSpecularMap(w, h, borderRadius, clampedBezel * 2.5),
    );
    dispMapRef.current?.setAttribute("scale", String(maxDisp * scaleRatio));
  };

  useEffect(() => {
    if (svgSupported) rebuildFilter();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [svgSupported, width, height, borderRadius, glassThickness, bezelWidth, ior, scaleRatio]);

  useEffect(() => {
    if (!containerRef.current) return;
    const ro = new ResizeObserver(() => {
      if (svgSupported) setTimeout(rebuildFilter, 0);
    });
    ro.observe(containerRef.current);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [svgSupported]);

  const supportsSVGFilters = () => {
    if (typeof window === "undefined" || typeof document === "undefined") {
      return false;
    }
    // 平台判定统一走 @/lib/env/platform（不在组件里内联 navigator，见 conventions.md #1）。
    // Safari / Firefox / macOS（含 iPadOS 桌面级 UA）上 backdrop-filter: url(#svg) 位移滤镜会错位
    // → 回退到 CSS 假倒角磨砂玻璃（见 issue #1）。
    if (isWebkitSafari() || isFirefox() || isMacOS()) {
      return false;
    }
    const div = document.createElement("div");
    div.style.backdropFilter = `url(#${filterId})`;
    return div.style.backdropFilter !== "";
  };

  useEffect(() => {
    // 仅客户端挂载后探测一次：故意用 effect + setState（而非 useState 懒初始化），
    // 否则 SSR 与客户端首帧 className 不一致会触发 hydration mismatch。
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSvgSupported(supportsSVGFilters());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const containerStyle: React.CSSProperties = {
    ...style,
    width: typeof width === "number" ? `${width}px` : width,
    height: typeof height === "number" ? `${height}px` : height,
    borderRadius: `${borderRadius}px`,
    "--filter-id": `url(#${filterId})`,
    "--glass-saturation": saturation,
    "--glass-tint-color": tint,
    "--glass-tint-opacity": tintOpacity,
    "--glass-inner-shadow-color": innerShadowColor,
    "--glass-inner-shadow-blur": `${innerShadowBlur}px`,
    "--glass-inner-shadow-spread": `${innerShadowSpread}px`,
    "--glass-outer-shadow-blur": `${outerShadowBlur}px`,
  } as React.CSSProperties;

  return (
    <div
      ref={containerRef}
      className={`glass-surface ${svgSupported ? "glass-surface--svg" : "glass-surface--fallback"} ${className}`}
      style={containerStyle}
    >
      <svg className="glass-surface__filter" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <filter id={filterId} colorInterpolationFilters="sRGB" x="0%" y="0%" width="100%" height="100%">
            <feGaussianBlur in="SourceGraphic" stdDeviation={blur} result="blurred_source" />
            <feImage
              ref={dispImageRef}
              x="0"
              y="0"
              width="100%"
              height="100%"
              preserveAspectRatio="none"
              result="disp_map"
            />
            <feDisplacementMap
              ref={dispMapRef}
              in="blurred_source"
              in2="disp_map"
              xChannelSelector="R"
              yChannelSelector="G"
              result="displaced"
            />
            <feColorMatrix
              in="displaced"
              type="saturate"
              values={String(specularSaturation)}
              result="displaced_sat"
            />
            <feImage
              ref={specImageRef}
              x="0"
              y="0"
              width="100%"
              height="100%"
              preserveAspectRatio="none"
              result="spec_layer"
            />
            <feComposite in="displaced_sat" in2="spec_layer" operator="in" result="spec_masked" />
            <feComponentTransfer in="spec_layer" result="spec_faded">
              <feFuncA type="linear" slope={specularOpacity} />
            </feComponentTransfer>
            <feBlend in="spec_masked" in2="displaced" mode="normal" result="with_sat" />
            <feBlend in="spec_faded" in2="with_sat" mode="normal" />
          </filter>
        </defs>
      </svg>

      <div className="glass-surface__content">{children}</div>
    </div>
  );
};

export default GlassSurface;
