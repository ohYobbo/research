/**
 * 液态玻璃折射核（iOS 26 Liquid Glass 风格）。
 *
 * 物理级折射：按折射率(IOR) + 凸边曲面(convex squircle bezel)用斯涅尔定律算出边缘的折射剖面，
 * 再在 canvas 上逐像素生成位移图 —— 只有「倒角环」折射、中心保持零位移（清透），配一张独立的
 * 高光(specular)图做包边反光。位移图/高光图以 data URL 喂给 SVG <feImage>，由 backdrop-filter 折射。
 *
 * 算法重实现自 archisvaze/liquid-glass（SVG 版，MIT 精神的公开 demo，仓库无 LICENSE 文件），
 * 其折射滤镜起点又源自 chakachuk 的 CodePen glass-distortion。此处为 TS 重写，非逐字拷贝。
 *
 * 全部函数依赖 <canvas>，仅可在客户端调用。
 */

/** 边缘曲面高度函数：入参 x∈[0,1]（0=倒角外缘，1=玻璃内平面），出参归一化高度 y∈[0,1]。 */
export type SurfaceFn = (x: number) => number;

export const SURFACE_FNS: Record<string, SurfaceFn> = {
  // 凸角方形（squircle）：iOS 那种饱满、外缘陡内缘缓的倒角剖面。
  convexSquircle: (x) => Math.pow(1 - Math.pow(1 - x, 4), 0.25),
  convexCircle: (x) => Math.sqrt(1 - (1 - x) * (1 - x)),
  concave: (x) => 1 - Math.sqrt(1 - (1 - x) * (1 - x)),
};

/**
 * 沿倒角横切面逐样本做斯涅尔折射，返回每个采样点的横向位移量（未归一化，像素级）。
 * @param glassThickness 玻璃厚度（越大折射位移越强）
 * @param bezelWidth     倒角带宽度（像素）
 * @param heightFn       倒角曲面函数
 * @param ior            折射率（1=无折射，越大边缘弯折越强）
 * @param samples        采样数（默认 128）
 */
export function refractionProfile(
  glassThickness: number,
  bezelWidth: number,
  heightFn: SurfaceFn,
  ior: number,
  samples = 128,
): Float64Array {
  const eta = 1 / ior;
  // 折射入射法线 (nx, ny)（已归一化），返回折射方向 [rx, ry]；全反射时返回 null。
  const refract = (nx: number, ny: number): [number, number] | null => {
    const dot = ny;
    const k = 1 - eta * eta * (1 - dot * dot);
    if (k < 0) return null;
    const sq = Math.sqrt(k);
    return [-(eta * dot + sq) * nx, eta - (eta * dot + sq) * ny];
  };

  const profile = new Float64Array(samples);
  for (let i = 0; i < samples; i++) {
    const x = i / samples;
    const y = heightFn(x);
    // 数值求导拿曲面斜率 → 表面法线。
    const dx = x < 1 ? 0.0001 : -0.0001;
    const deriv = (heightFn(x + dx) - y) / dx;
    const mag = Math.sqrt(deriv * deriv + 1);
    const ref = refract(-deriv / mag, -1 / mag);
    if (!ref) {
      profile[i] = 0;
      continue;
    }
    // 折射线走到玻璃底面时的横向偏移。
    profile[i] = ref[0] * ((y * bezelWidth + glassThickness) / ref[1]);
  }
  return profile;
}

/** profile 的最大绝对值（用于归一化位移图 + 反算 feDisplacementMap 的 scale）。 */
export function maxDisplacement(profile: Float64Array): number {
  let m = 0;
  for (const v of profile) m = Math.max(m, Math.abs(v));
  return m || 1;
}

/**
 * 生成位移图 data URL。R 通道编码 x 位移、G 通道编码 y 位移（128=零位移）；
 * 只有圆角矩形的倒角环（r-bezel .. r）写入位移，内区与外区保持 (128,128)=清透。
 */
export function buildDisplacementMap(
  w: number,
  h: number,
  radius: number,
  bezelWidth: number,
  profile: Float64Array,
  maxDisp: number,
): string {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) return "";
  const img = ctx.createImageData(w, h);
  const d = img.data;
  // 底色：零位移 + 不透明。
  for (let i = 0; i < d.length; i += 4) {
    d[i] = 128;
    d[i + 1] = 128;
    d[i + 2] = 0;
    d[i + 3] = 255;
  }

  const r = radius;
  const rSq = r * r;
  const r1Sq = (r + 1) ** 2;
  const rBSq = Math.max(r - bezelWidth, 0) ** 2;
  const wB = w - r * 2;
  const hB = h - r * 2;
  const S = profile.length;
  const outer = Math.sqrt(r1Sq);
  const inner = Math.sqrt(rSq);

  for (let y1 = 0; y1 < h; y1++) {
    for (let x1 = 0; x1 < w; x1++) {
      // 把像素映射到「离最近圆角中心」的相对坐标：直边区一个分量恒 0。
      const x = x1 < r ? x1 - r : x1 >= w - r ? x1 - r - wB : 0;
      const y = y1 < r ? y1 - r : y1 >= h - r ? y1 - r - hB : 0;
      const dSq = x * x + y * y;
      if (dSq > r1Sq || dSq < rBSq) continue;
      const dist = Math.sqrt(dSq);
      const fromSide = r - dist;
      // 外缘 1px 抗锯齿渐隐。
      const op = dSq < rSq ? 1 : 1 - (dist - inner) / (outer - inner);
      if (op <= 0 || dist === 0) continue;
      const cos = x / dist;
      const sin = y / dist;
      const bi = Math.min(((fromSide / bezelWidth) * S) | 0, S - 1);
      const disp = profile[bi] || 0;
      const dX = (-cos * disp) / maxDisp;
      const dY = (-sin * disp) / maxDisp;
      const idx = (y1 * w + x1) * 4;
      d[idx] = (128 + dX * 127 * op + 0.5) | 0;
      d[idx + 1] = (128 + dY * 127 * op + 0.5) | 0;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL();
}

/**
 * 生成高光图 data URL：倒角环上按入射光方向算包边反光（灰度 + alpha），
 * 越贴外缘、法线越对准光源方向越亮。
 */
export function buildSpecularMap(
  w: number,
  h: number,
  radius: number,
  bezelWidth: number,
  angle = Math.PI / 3,
): string {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) return "";
  const img = ctx.createImageData(w, h);
  const d = img.data;
  d.fill(0);

  const r = radius;
  const rSq = r * r;
  const r1Sq = (r + 1) ** 2;
  const rBSq = Math.max(r - bezelWidth, 0) ** 2;
  const wB = w - r * 2;
  const hB = h - r * 2;
  const outer = Math.sqrt(r1Sq);
  const inner = Math.sqrt(rSq);
  const sv: [number, number] = [Math.cos(angle), Math.sin(angle)];

  for (let y1 = 0; y1 < h; y1++) {
    for (let x1 = 0; x1 < w; x1++) {
      const x = x1 < r ? x1 - r : x1 >= w - r ? x1 - r - wB : 0;
      const y = y1 < r ? y1 - r : y1 >= h - r ? y1 - r - hB : 0;
      const dSq = x * x + y * y;
      if (dSq > r1Sq || dSq < rBSq) continue;
      const dist = Math.sqrt(dSq);
      const fromSide = r - dist;
      const op = dSq < rSq ? 1 : 1 - (dist - inner) / (outer - inner);
      if (op <= 0 || dist === 0) continue;
      const cos = x / dist;
      const sin = -y / dist;
      const dot = Math.abs(cos * sv[0] + sin * sv[1]);
      const edge = Math.sqrt(Math.max(0, 1 - (1 - fromSide) ** 2));
      const coeff = dot * edge;
      const col = (255 * coeff) | 0;
      const alpha = (col * coeff * op) | 0;
      const idx = (y1 * w + x1) * 4;
      d[idx] = col;
      d[idx + 1] = col;
      d[idx + 2] = col;
      d[idx + 3] = alpha;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL();
}
