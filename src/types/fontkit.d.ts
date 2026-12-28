/**
 * fontkit 2.x 未随包发布类型声明，且无 @types/fontkit。
 * 这里只声明 PDF 导出用到的最小面：openSync(path) → 读取字体的 characterSet（码点数组）。
 * 用途见 src/lib/export/pdf/fonts.ts 的 sanitizeForFont（以字体实际 cmap 为唯一真源）。
 */
declare module "fontkit" {
  interface FontkitFont {
    /** 字体 cmap 覆盖的全部 Unicode 码点 */
    characterSet: number[];
  }
  export function openSync(path: string): FontkitFont;
}
