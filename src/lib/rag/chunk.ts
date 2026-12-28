/**
 * 文档分块（v2：结构化切块）。
 *
 * 分块是 RAG 检索质量的生死线。这里：
 * - 跟踪 markdown 标题**层级栈**，产出面包屑 `metadata.headingPath`（如
 *   ["运维手册","消息队列","参数默认值"]），并把面包屑拼进 `embeddingText`
 *   送嵌入——正文不复述模块名的「匿名同形句」（手册类文档的常态）靠它在
 *   向量空间分开；`content` 保持原文，展示/引用不受影响；
 * - **节边界强制分块**：chunk 绝不跨标题节，面包屑对整块恒真；节切换不带
 *   overlap（跨节回填只会污染下一节的向量）；
 * - markdown 表格是**原子段**：整表优先同块（行间保留换行），超预算时按行
 *   分片、每片复用表头行，绝不拦腰切断行；
 * - 节内按句子切分（中文句末标点 + 英文标点 + 段落换行）贪心打包到 token
 *   预算，块间带 overlap（复用前块尾部句子）；单句超预算时按字符硬切。
 */

export interface ChunkOptions {
  /** 每块 token 上限（估算值），默认 500 */
  maxTokens?: number;
  /** 块间重叠的 token 预算（用前块尾部句子回填，仅节内生效），默认 80 */
  overlap?: number;
}

export interface ChunkMetadata {
  /** 最内层标题（向后兼容：引用标注等旧消费方沿用） */
  heading?: string;
  /** 标题层级面包屑，自外向内；无标题的前言部分不带此字段 */
  headingPath?: string[];
}

export interface Chunk {
  seq: number;
  /** 原文内容：展示、引用弹窗、全文语义都用它 */
  content: string;
  /**
   * 实际送嵌入的文本：`面包屑 > 路径\n内容`；无标题时等于 content。
   * 检索向量因此携带章节归属，query 提到的模块/章节名才能对上。
   */
  embeddingText: string;
  tokenCount: number;
  metadata: ChunkMetadata;
}

type SegmentKind = "sentence" | "table";

interface Segment {
  text: string;
  /** 所属标题路径（自外向内）；[] = 无标题前言 */
  path: string[];
  kind: SegmentKind;
}

// CJK 字符（含中日韩统一表意 + 假名）：估算 token 时按 ~1 token/字
const CJK_RE = /[㐀-鿿豈-﫿぀-ヿ]/g;

/** 估算 token 数：CJK 字约 1 token，其余字符约 4 字符 1 token。 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const cjk = (text.match(CJK_RE) || []).length;
  const rest = text.length - cjk;
  return Math.ceil(cjk + rest / 4);
}

/** 句子切分：在中英文句末标点后切（保留标点）。 */
function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[。！？；…!?;])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** markdown 表格行（含分隔行）。 */
function isTableLine(line: string): boolean {
  return line.trim().startsWith("|");
}

/** 把文档拆成「带标题路径的段」：句子段 + 表格原子段。 */
function toSegments(text: string): Segment[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const segs: Segment[] = [];
  // 标题层级栈：新标题弹出所有 level ≥ 自身的栈顶再入栈
  const stack: Array<{ level: number; title: string }> = [];
  const path = () => stack.map((s) => s.title);
  let buf: string[] = [];
  let tableBuf: string[] = [];

  const flushPara = () => {
    const para = buf.join(" ").trim();
    buf = [];
    if (!para) return;
    for (const s of splitSentences(para)) {
      segs.push({ text: s, path: path(), kind: "sentence" });
    }
  };
  const flushTable = () => {
    if (tableBuf.length === 0) return;
    segs.push({ text: tableBuf.join("\n"), path: path(), kind: "table" });
    tableBuf = [];
  };

  for (const line of lines) {
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      flushPara();
      flushTable();
      const level = h[1].length;
      while (stack.length > 0 && stack[stack.length - 1].level >= level) {
        stack.pop();
      }
      stack.push({ level, title: h[2].trim() });
      continue;
    }
    if (isTableLine(line)) {
      flushPara();
      tableBuf.push(line.trim());
      continue;
    }
    flushTable();
    if (line.trim() === "") {
      flushPara();
      continue;
    }
    buf.push(line.trim());
  }
  flushPara();
  flushTable();
  return segs;
}

/** 把超长单句按字符硬切成不超预算的片段（估算下 CJK 1 字≈1 token，故按 maxTokens 个字符切）。 */
function hardSplit(text: string, maxTokens: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += maxTokens) {
    out.push(text.slice(i, i + maxTokens));
  }
  return out;
}

/**
 * 超预算表格按行分片：每片复用表头（首行 + 分隔行），行绝不拦腰切。
 * 病态的超长单行会让该片略超预算——相比切碎一行表格数据，超一点是更小的恶。
 */
function splitTableByRows(tableText: string, maxTokens: number): string[] {
  const lines = tableText.split("\n");
  const hasHeader = lines.length >= 2 && /^\s*\|[\s:|-]*$/.test(lines[1]);
  const header = hasHeader ? lines.slice(0, 2) : [];
  const rows = lines.slice(header.length);
  const headerTokens = estimateTokens(header.join("\n"));

  const parts: string[] = [];
  let cur: string[] = [...header];
  let tokens = headerTokens;
  for (const row of rows) {
    const t = estimateTokens(row);
    if (cur.length > header.length && tokens + t > maxTokens) {
      parts.push(cur.join("\n"));
      cur = [...header];
      tokens = headerTokens;
    }
    cur.push(row);
    tokens += t;
  }
  if (cur.length > header.length) parts.push(cur.join("\n"));
  // 兜底：无数据行（病态超长表头）时至少完整保留原表，不许静默丢弃
  return parts.length > 0 ? parts : [tableText];
}

function sumTokens(segs: Segment[]): number {
  return segs.reduce((n, s) => n + estimateTokens(s.text), 0);
}

/** 取 segs 尾部、累计不超 overlap token 的句子（保持原顺序），用作下一块的 overlap 开头。 */
function tailWithinTokens(segs: Segment[], overlap: number): Segment[] {
  if (overlap <= 0) return [];
  const tail: Segment[] = [];
  let tokens = 0;
  for (let i = segs.length - 1; i >= 0; i--) {
    if (segs[i].kind !== "sentence") break; // 表格不参与 overlap 回填
    const t = estimateTokens(segs[i].text);
    if (tokens + t > overlap) break;
    tail.unshift(segs[i]);
    tokens += t;
  }
  return tail;
}

const pathKey = (p: string[]) => p.join("\n");

/** 组装块内容：连续句子以空格相连，表格独立成行块（行间换行保留）。 */
function renderContent(segs: Segment[]): string {
  const parts: string[] = [];
  let run: string[] = [];
  for (const s of segs) {
    if (s.kind === "sentence") {
      run.push(s.text);
      continue;
    }
    if (run.length > 0) {
      parts.push(run.join(" "));
      run = [];
    }
    parts.push(s.text);
  }
  if (run.length > 0) parts.push(run.join(" "));
  return parts.join("\n");
}

export function chunkDocument(text: string, opts: ChunkOptions = {}): Chunk[] {
  const maxTokens = opts.maxTokens ?? 500;
  const overlap = opts.overlap ?? 80;
  const segments = toSegments(text);

  const raw: Segment[][] = []; // 每个元素是一块的段列表（路径恒一致）
  let cur: Segment[] = [];

  const flush = () => {
    if (cur.length > 0) raw.push(cur);
  };

  for (const seg of segments) {
    // 节边界：chunk 不跨标题节，切换时直接收尾、不带 overlap
    if (cur.length > 0 && pathKey(cur[0].path) !== pathKey(seg.path)) {
      flush();
      cur = [];
    }

    const segTokens = estimateTokens(seg.text);

    if (seg.kind === "table") {
      // 表格原子段：装不下当前块就收尾（不回填 overlap，表格自带完整语义）
      if (cur.length > 0 && sumTokens(cur) + segTokens > maxTokens) {
        flush();
        cur = [];
      }
      if (segTokens > maxTokens) {
        // 整表超预算：按行分片，每片独立成块（表头复用）
        flush();
        cur = [];
        for (const part of splitTableByRows(seg.text, maxTokens)) {
          raw.push([{ ...seg, text: part }]);
        }
        continue;
      }
      cur.push(seg);
      continue;
    }

    // 超长单句：先收尾当前块，再硬切成独立块
    if (segTokens > maxTokens) {
      flush();
      cur = [];
      for (const piece of hardSplit(seg.text, maxTokens)) {
        raw.push([{ ...seg, text: piece }]);
      }
      continue;
    }

    // 当前块加上这句会超预算：收尾，并用尾部句子作下一块 overlap 开头（同节内）
    if (sumTokens(cur) + segTokens > maxTokens && cur.length > 0) {
      flush();
      const carried = tailWithinTokens(cur, overlap);
      // overlap 回填后若放不下当前句，则放弃 overlap，保证不超预算
      cur = sumTokens(carried) + segTokens > maxTokens ? [] : carried.slice();
    }
    cur.push(seg);
  }
  flush();

  return raw.map((segs, i) => {
    const content = renderContent(segs);
    const path = segs[0].path;
    const metadata: ChunkMetadata =
      path.length > 0
        ? { heading: path[path.length - 1], headingPath: path }
        : {};
    const embeddingText =
      path.length > 0 ? `${path.join(" > ")}\n${content}` : content;
    return {
      seq: i,
      content,
      embeddingText,
      tokenCount: estimateTokens(content),
      metadata,
    };
  });
}
