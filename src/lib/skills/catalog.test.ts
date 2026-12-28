import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { loadSkillCatalog, readSkillContent, readSkillFile } from "./catalog";

async function makeSkill(
  root: string,
  dirName: string,
  body: string,
): Promise<void> {
  const dir = path.join(root, dirName);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "SKILL.md"), body, "utf8");
}

describe("loadSkillCatalog", () => {
  let root: string;
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "skills-test-"));
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
    warnSpy.mockRestore();
  });

  it("列出合法 skill 的 name/description/dir", async () => {
    await makeSkill(
      root,
      "code-review",
      "---\nname: code-review\ndescription: 项目代码审查规则\n---\n\n# 正文",
    );
    const list = await loadSkillCatalog(root);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      name: "code-review",
      description: "项目代码审查规则",
      dir: "code-review",
    });
  });

  it("缺 frontmatter / 缺 name / 缺 description / name 与目录不一致 都被跳过", async () => {
    await makeSkill(root, "no-front", "# 没有 frontmatter\n");
    await makeSkill(
      root,
      "miss-name",
      "---\ndescription: 缺 name\n---\nbody",
    );
    await makeSkill(
      root,
      "miss-desc",
      "---\nname: miss-desc\n---\nbody",
    );
    await makeSkill(
      root,
      "wrong-name",
      "---\nname: other\ndescription: 名字不匹配\n---\nbody",
    );
    const list = await loadSkillCatalog(root);
    expect(list).toHaveLength(0);
    expect(warnSpy).toHaveBeenCalled();
  });

  it("子目录无 SKILL.md 被跳过", async () => {
    await fs.mkdir(path.join(root, "empty"), { recursive: true });
    const list = await loadSkillCatalog(root);
    expect(list).toHaveLength(0);
  });

  it("跳过 README.md 等顶层文件，只看子目录", async () => {
    await fs.writeFile(path.join(root, "README.md"), "目录说明", "utf8");
    await makeSkill(
      root,
      "ok",
      "---\nname: ok\ndescription: 合法\n---\nbody",
    );
    const list = await loadSkillCatalog(root);
    expect(list.map((s) => s.name)).toEqual(["ok"]);
  });

  it("根目录不存在时返回空数组", async () => {
    const list = await loadSkillCatalog(path.join(root, "not-here"));
    expect(list).toEqual([]);
  });
});

describe("readSkillContent", () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "skills-read-"));
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it("返回 SKILL.md 全文（含 frontmatter）", async () => {
    const body =
      "---\nname: foo\ndescription: hi\n---\n\n# 标题\n正文";
    await makeSkill(root, "foo", body);
    const content = await readSkillContent(root, "foo");
    expect(content).toBe(body);
  });

  it("未知 skill 名抛错（白名单防越权）", async () => {
    await makeSkill(
      root,
      "ok",
      "---\nname: ok\ndescription: d\n---\nb",
    );
    await expect(readSkillContent(root, "unknown")).rejects.toThrow(
      /unknown skill/,
    );
  });

  it("name 含路径片段被拒绝", async () => {
    await expect(readSkillContent(root, "../escape")).rejects.toThrow(
      /unknown skill/,
    );
    await expect(readSkillContent(root, "a/b")).rejects.toThrow(
      /unknown skill/,
    );
  });
});

describe("readSkillFile", () => {
  let root: string;

  async function makeRef(
    dirName: string,
    relPath: string,
    content: string,
  ): Promise<void> {
    const file = path.join(root, dirName, relPath);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content, "utf8");
  }

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "skills-ref-"));
    await makeSkill(root, "foo", "---\nname: foo\ndescription: d\n---\nbody");
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it("返回 references 下 .md 文件全文", async () => {
    await makeRef("foo", "references/fields.md", "# 字段表\n内容");
    const out = await readSkillFile(root, "foo", "references/fields.md");
    expect(out).toBe("# 字段表\n内容");
  });

  it("支持 references 下的嵌套 .md", async () => {
    await makeRef("foo", "references/sub/deep.md", "深层");
    const out = await readSkillFile(root, "foo", "references/sub/deep.md");
    expect(out).toBe("深层");
  });

  it("未知 skill 被拒绝（白名单）", async () => {
    await expect(
      readSkillFile(root, "unknown", "references/x.md"),
    ).rejects.toThrow(/unknown skill/);
  });

  it("references 之外的路径被拒绝（收紧：仅 references/）", async () => {
    await makeRef("foo", "notes.md", "skill 根下");
    await expect(readSkillFile(root, "foo", "notes.md")).rejects.toThrow(
      /references/,
    );
    await makeRef("foo", "other/x.md", "别的目录");
    await expect(readSkillFile(root, "foo", "other/x.md")).rejects.toThrow(
      /references/,
    );
  });

  it("非 .md 文件被拒绝（收紧：仅 .md）", async () => {
    await makeRef("foo", "references/data.json", "{}");
    await expect(
      readSkillFile(root, "foo", "references/data.json"),
    ).rejects.toThrow(/\.md/);
  });

  it("`..` 越权逃逸被拒绝", async () => {
    await expect(
      readSkillFile(root, "foo", "references/../../escape.md"),
    ).rejects.toThrow(/references/);
  });

  it("绝对路径被拒绝", async () => {
    await expect(readSkillFile(root, "foo", "/etc/passwd")).rejects.toThrow(
      /references/,
    );
  });

  it("文件不存在抛错", async () => {
    await expect(
      readSkillFile(root, "foo", "references/missing.md"),
    ).rejects.toThrow();
  });
});

describe("bundled skills", () => {
  it("xiaohongshu-write 作为内置 skill 被识别且排除独立分析场景", async () => {
    const root = path.join(process.cwd(), "skills");
    const list = await loadSkillCatalog(root);
    const skill = list.find((item) => item.name === "xiaohongshu-write");

    expect(skill).toBeDefined();
    expect(skill?.dir).toBe("xiaohongshu-write");
    expect(skill?.description).toContain("小红书成稿");
    expect(skill?.description).toContain("不要用于独立的爆款分析");
  });
});
