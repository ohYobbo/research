/**
 * 通用骨架屏（antd Skeleton 的观感）：**只控制行数**，不为每个位置定制版式。
 *
 * 为什么收成一个组件：此前热榜、AI 热点、文档库、会话列表各写了一份骨架，各自复刻
 * 自己那块的 padding 与参差宽度序列。收益很薄——用户看到的都是「一列灰条在扫光」——
 * 代价却是每加一处列表就多一个几十行的文件，且四份的行高、间距、动效各飘各的。
 * 现在调用方只回答一个问题：**这块地方大概几行**。
 *
 * 末行短一截（61%，antd 的取值）是唯一保留的"造型"：一列等长的条看起来像表格边框，
 * 末行收短才读得出是段落文本。
 */
export function Skeleton({
  rows = 4,
  className = "",
  "data-testid": testId,
}: {
  /** 铺几行。按目标区域一屏能放下的条数给即可，不必精确 */
  rows?: number;
  /** 容器额外类名（间距等由调用方按所在版式给） */
  className?: string;
  "data-testid"?: string;
}) {
  return (
    <div
      aria-hidden
      {...(testId ? { "data-testid": testId } : {})}
      className={`flex flex-col gap-3 ${className}`}
    >
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className={`skeleton-bar h-4 rounded ${
            i === rows - 1 && rows > 1 ? "w-[61%]" : "w-full"
          }`}
        />
      ))}
    </div>
  );
}
