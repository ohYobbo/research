import { promises as fs } from "node:fs";
import path from "node:path";
import type { SkillMeta } from "./types";

/**
 * 解析 SKILL.md 的 frontmatter。仅识别 `---\n key: value ...\n---\n` 包裹，
 * 不支持复杂 YAML（嵌套、数组、引号转义）；这是受控约定，开发者按约定写即可。
 */
function parseFrontmatter(text: string): Record<string, string> | null {
  if (!text.startsWith("---\n") && !text.startsWith("---\r\n")) return null;
  const end = text.indexOf("\n---", 4);
  if (end < 0) return null;
  const body = text.slice(4, end);
  const out: Record<string, string> = {};
  for (const line of body.split("\n")) {
    const m = /^([a-zA-Z_][\w-]*)\s*:\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    out[m[1]] = m[2];
  }
  return out;
}

/**
 * 扫描 `root` 下的子目录，识别合法 skill（必含 SKILL.md + 合法 frontmatter）。
 * 非法 skill 跳过并 console.warn，不阻塞启动。
 */
export async function loadSkillCatalog(root: string): Promise<SkillMeta[]> {
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch {
    // 根目录不存在视为空目录
    return [];
  }
  const out: SkillMeta[] = [];
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const dir = ent.name;
    const file = path.join(root, dir, "SKILL.md");
    let raw: string;
    try {
      raw = await fs.readFile(file, "utf8");
    } catch {
      // 子目录没有 SKILL.md，静默跳过
      continue;
    }
    const fm = parseFrontmatter(raw);
    if (!fm) {
      console.warn(`[skills] ${dir}/SKILL.md 缺 frontmatter，跳过`);
      continue;
    }
    const name = fm.name?.trim();
    const description = fm.description?.trim();
    if (!name) {
      console.warn(`[skills] ${dir}/SKILL.md frontmatter 缺 name，跳过`);
      continue;
    }
    if (!description) {
      console.warn(`[skills] ${dir}/SKILL.md frontmatter 缺 description，跳过`);
      continue;
    }
    if (name !== dir) {
      console.warn(
        `[skills] ${dir}/SKILL.md 的 name="${name}" 与目录名不一致，跳过`,
      );
      continue;
    }
    out.push({ name, description, dir });
  }
  return out;
}

/**
 * 读 skill 全文。`name` 必须在 catalog 中（白名单防越权），不允许任何路径片段。
 */
export async function readSkillContent(
  root: string,
  name: string,
): Promise<string> {
  const catalog = await loadSkillCatalog(root);
  const hit = catalog.find((s) => s.name === name);
  if (!hit) {
    throw new Error(`unknown skill: ${name}`);
  }
  const file = path.join(root, hit.dir, "SKILL.md");
  return fs.readFile(file, "utf8");
}

/**
 * 读 skill 的补充文件（CC 风格 references，按需加载）。多重沙箱：
 * 1. `skill` 必须在 catalog 中（白名单）
 * 2. 收紧：`relPath` 解析后必须落在 `<skill>/references/` 内（拒绝绝对路径、`..` 逃逸）
 * 3. 收紧：仅允许 `.md` 文件
 * `relPath` 相对 skill 目录，约定以 `references/` 开头，如 `references/fields.md`。
 */
export async function readSkillFile(
  root: string,
  skill: string,
  relPath: string,
): Promise<string> {
  const catalog = await loadSkillCatalog(root);
  const hit = catalog.find((s) => s.name === skill);
  if (!hit) {
    throw new Error(`unknown skill: ${skill}`);
  }
  const skillDir = path.join(root, hit.dir);
  const refRoot = path.join(skillDir, "references");
  const resolved = path.resolve(skillDir, relPath);
  const rel = path.relative(refRoot, resolved);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`path must be inside references/: ${relPath}`);
  }
  if (!resolved.endsWith(".md")) {
    throw new Error(`only .md references allowed: ${relPath}`);
  }
  const st = await fs.stat(resolved);
  if (!st.isFile()) {
    throw new Error(`not a file: ${relPath}`);
  }
  return fs.readFile(resolved, "utf8");
}
