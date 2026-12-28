export type SkillStatus = "loading" | "loaded" | "error";

export interface SkillMeta {
  /** kebab-case 唯一名，必须等于目录名 */
  name: string;
  /** 一句话描述，注入到系统提示中，用于触发模型 tool 调用 */
  description: string;
  /** 相对 skills 根目录的子目录名 */
  dir: string;
}

export interface SkillState {
  name: string;
  status: SkillStatus;
  /** error 状态时的具体原因，用于 UI tooltip */
  error?: string;
  /**
   * `skill`=技能本体；`reference`=技能补充文件；`search`=web_search 联网；
   * `knowledge`=knowledge_search 文档库。
   * reference 不计入「用了 N 个技能」，其余各计入
   */
  kind?: "skill" | "reference" | "search" | "knowledge";
}
