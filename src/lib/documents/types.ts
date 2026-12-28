import type { SourceType } from "./accept";

export type DocumentStatus = "processing" | "ready" | "error";

/** 文档面板列表项（前端视角，camelCase）。 */
export interface DocumentSummary {
  id: string;
  title: string;
  status: DocumentStatus;
  chunkCount: number;
  /** 文件格式，用于列表图标；旧记录/接口未透传时可空 */
  sourceType?: SourceType;
}
