import { afterEach, describe, expect, it, vi } from "vitest";

import { createCharBudget } from "./budget";

// execute 不暴露 fetchImpl（那是客户端内部实现），故在模块层拦截，只验证转发。
// 客户端自身对预算的消耗由 redfox-gzh.test.ts / redfox-xiaohongshu.test.ts 覆盖。
const clients = {
  gzh: vi.fn().mockResolvedValue({ items: [] }),
  xhs: vi.fn().mockResolvedValue({ items: [] }),
};
vi.mock("./redfox-gzh", () => ({
  searchGzhHotArticles: (...args: unknown[]) => clients.gzh(...args),
  GZH_COVERAGE_NOTE: "note",
}));
vi.mock("./redfox-xiaohongshu", () => ({
  searchXiaohongshuHotNotes: (...args: unknown[]) => clients.xhs(...args),
}));
import {
  DATA_TOOLS,
  availableDataTools,
  dataToolsForRound,
  findDataTool,
  untrustedToolNames,
} from "./data-tools";

const ALL_SKILLS = new Set(["writer", "xiaohongshu-write", "research"]);

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("数据工具注册表", () => {
  it("每条记录都声明了门控、限额与围栏所需的全部字段", () => {
    for (const spec of DATA_TOOLS) {
      expect(spec.name).toBe(spec.tool.function.name);
      expect(spec.requiredSkill).toBeTruthy();
      expect(typeof spec.isConfigured).toBe("function");
      expect(spec.maxCalls()).toBeGreaterThan(0);
      expect(spec.limitMessage(2)).toContain(spec.name);
      expect(typeof spec.untrusted).toBe("boolean");
    }
  });

  it("外部数据工具的描述必须点名依赖的 skill，避免模型在别的场景乱调", () => {
    for (const spec of DATA_TOOLS.filter((s) => s.untrusted)) {
      expect(spec.tool.function.description).toContain(spec.requiredSkill);
    }
  });

  it("外部数据工具全部标 untrusted", () => {
    expect(findDataTool("search_xiaohongshu_hot_notes")!.untrusted).toBe(true);
    expect(findDataTool("search_gzh_hot_articles")!.untrusted).toBe(true);
    // 热榜读的是自己库里的行，但内容是平台 UGC —— 存储型注入通道，必须进围栏
    expect(findDataTool("get_hot_topics")!.untrusted).toBe(true);
  });

  it("工具名唯一，findDataTool 能按名取回，未知名返回 undefined", () => {
    const names = DATA_TOOLS.map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) {
      expect(findDataTool(name)?.name).toBe(name);
    }
    expect(findDataTool("web_search")).toBeUndefined();
    expect(findDataTool("不存在")).toBeUndefined();
  });

  describe("门控矩阵", () => {
    it("没有 REDFOX_API_KEY 时全部工具不可用", () => {
      vi.stubEnv("REDFOX_API_KEY", "");
      expect(availableDataTools(ALL_SKILLS)).toHaveLength(0);
      expect(untrustedToolNames(ALL_SKILLS)).toHaveLength(0);
    });

    it("有 key 但目录里缺对应 skill 时，该工具不可用", () => {
      vi.stubEnv("REDFOX_API_KEY", "k");
      const onlyWriter = new Set(["writer"]);
      const names = availableDataTools(onlyWriter).map((s) => s.name);

      expect(names).toContain("search_gzh_hot_articles");
      expect(names).not.toContain("search_xiaohongshu_hot_notes");
    });

    it("配置齐备但本轮未加载依赖 skill 时不下发 schema", () => {
      vi.stubEnv("REDFOX_API_KEY", "k");
      const tools = dataToolsForRound({
        loadedSkills: new Set(),
        catalogSkills: ALL_SKILLS,
      });
      expect(tools).toHaveLength(0);
    });

    it("只加载了 writer 时只下发公众号工具，加载 xhs 后才下发小红书工具", () => {
      vi.stubEnv("REDFOX_API_KEY", "k");

      const afterWriter = dataToolsForRound({
        loadedSkills: new Set(["writer"]),
        catalogSkills: ALL_SKILLS,
      }).map((t) => t.function.name);
      expect(afterWriter).toEqual(["search_gzh_hot_articles"]);

      const afterBoth = dataToolsForRound({
        loadedSkills: new Set(["writer", "xiaohongshu-write"]),
        catalogSkills: ALL_SKILLS,
      }).map((t) => t.function.name);
      expect(afterBoth).toHaveLength(2);
      expect(afterBoth).toContain("search_xiaohongshu_hot_notes");
    });

    it("注入防护声明的工具清单与可用工具一致（防止漏改声明）", () => {
      vi.stubEnv("REDFOX_API_KEY", "k");
      expect(untrustedToolNames(ALL_SKILLS)).toEqual(
        availableDataTools(ALL_SKILLS).map((s) => s.name),
      );
    });
  });

  describe("限额 env 化", () => {
    it("两个工具各自读自己的 env，非法值回落默认 2", () => {
      const xhs = findDataTool("search_xiaohongshu_hot_notes")!;
      const gzh = findDataTool("search_gzh_hot_articles")!;

      vi.stubEnv("XIAOHONGSHU_MAX_SEARCHES", "5");
      vi.stubEnv("GZH_MAX_SEARCHES", "3");
      expect(xhs.maxCalls()).toBe(5);
      expect(gzh.maxCalls()).toBe(3);

      for (const bad of ["0", "-1", "abc", ""]) {
        vi.stubEnv("XIAOHONGSHU_MAX_SEARCHES", bad);
        expect(xhs.maxCalls()).toBe(2);
      }
    });
  });

  describe("入参校验（keyword 形状的外部数据工具）", () => {
    // 按 schema 里 required 是否含 keyword 来筛，而**不是**按 untrusted 筛——
    // untrusted 说的是「结果要不要进围栏」，跟入参形状无关（get_hot_topics 就是
    // untrusted 但不吃 keyword）。用 untrusted 当筛子，每加一个非 keyword 工具就会误伤。
    const specs = DATA_TOOLS.filter((s) =>
      (
        s.tool.function.parameters as { required?: readonly string[] }
      ).required?.includes("keyword"),
    );

    it("确实筛到了 keyword 形状的工具（防筛空后循环空转、断言形同虚设）", () => {
      expect(specs.map((s) => s.name)).toEqual([
        "search_xiaohongshu_hot_notes",
        "search_gzh_hot_articles",
      ]);
    });

    it("接受 keyword 并 trim，可选日期原样透传", () => {
      for (const spec of specs) {
        expect(
          spec.parse('{"keyword":"  减脂餐  ","startDate":"2026-07-01"}'),
        ).toEqual({ keyword: "减脂餐", startDate: "2026-07-01" });
      }
    });

    it("拒绝空 keyword、非字符串 keyword 与非法日期类型", () => {
      for (const spec of specs) {
        expect(() => spec.parse('{"keyword":"   "}')).toThrow(
          "keyword 必须是非空字符串",
        );
        expect(() => spec.parse('{"keyword":123}')).toThrow(
          "keyword 必须是非空字符串",
        );
        expect(() => spec.parse("{}")).toThrow("keyword 必须是非空字符串");
        expect(() => spec.parse('{"keyword":"k","startDate":1}')).toThrow(
          "startDate 必须是字符串",
        );
        expect(() => spec.parse('{"keyword":"k","endDate":true}')).toThrow(
          "endDate 必须是字符串",
        );
      }
    });

    it("参数不是合法 JSON 时抛错而不是静默放行", () => {
      for (const spec of specs) {
        expect(() => spec.parse("{不是json")).toThrow();
      }
    });
  });

  describe("get_hot_topics", () => {
    const spec = () => findDataTool("get_hot_topics")!;
    const HOT_SKILLS = new Set(["trend-research"]);

    it("不依赖 REDFOX_API_KEY 即可用（读自己库里的快照），但仍受 trend-research 门控", () => {
      vi.stubEnv("REDFOX_API_KEY", "");
      expect(spec().isConfigured()).toBe(true);
      expect(availableDataTools(HOT_SKILLS).map((s) => s.name)).toEqual([
        "get_hot_topics",
      ]);
      expect(
        dataToolsForRound({
          loadedSkills: new Set(["writer"]),
          catalogSkills: HOT_SKILLS,
        }),
      ).toHaveLength(0);
      expect(
        dataToolsForRound({
          loadedSkills: HOT_SKILLS,
          catalogSkills: HOT_SKILLS,
        }).map((t) => t.function.name),
      ).toEqual(["get_hot_topics"]);
    });

    it("出现在注入防护声明清单里——快照是存储型注入通道", () => {
      vi.stubEnv("REDFOX_API_KEY", "");
      expect(untrustedToolNames(HOT_SKILLS)).toEqual(["get_hot_topics"]);
    });

    it("平台白名单过滤：未知平台被剔除，全是未知则报错并列出可选值", () => {
      expect(spec().parse('{"platforms":["weibo","zhihu","twitter"]}')).toEqual({
        platforms: ["weibo", "zhihu"],
      });
      expect(() => spec().parse('{"platforms":["twitter"]}')).toThrow(
        "platforms 里没有可识别的平台",
      );
      // 不传 platforms = 全部，不报错
      expect(spec().parse("{}")).toEqual({});
    });

    it("topN 只接受正数，非法值直接不透传（由 query 层落默认）", () => {
      expect(spec().parse('{"topN":30}')).toEqual({ topN: 30 });
      expect(spec().parse('{"topN":10.7}')).toEqual({ topN: 10 });
      for (const bad of ["0", "-5", '"x"', "null"]) {
        expect(spec().parse(`{"topN":${bad}}`)).toEqual({});
      }
    });

    it("限额走 HOT_TOPICS_MAX_CALLS，默认 3", () => {
      expect(spec().maxCalls()).toBe(3);
      vi.stubEnv("HOT_TOPICS_MAX_CALLS", "7");
      expect(spec().maxCalls()).toBe(7);
      vi.stubEnv("HOT_TOPICS_MAX_CALLS", "abc");
      expect(spec().maxCalls()).toBe(3);
    });

    it("缺少读库能力时报明确错误，而不是拿 service-role 硬读", async () => {
      await expect(
        spec().execute({}, { budget: createCharBudget(1_000) }),
      ).rejects.toThrow("热榜查询不可用：缺少数据库访问能力");
    });
  });

  it("execute 把共享预算与 signal 一起下传给客户端", async () => {
    const budget = createCharBudget(1_000);
    const controller = new AbortController();

    await findDataTool("search_gzh_hot_articles")!.execute(
      { keyword: "k", startDate: "2026-07-01" },
      { budget, signal: controller.signal },
    );
    expect(clients.gzh).toHaveBeenCalledWith(
      { keyword: "k", startDate: "2026-07-01" },
      { budget, signal: controller.signal },
    );

    await findDataTool("search_xiaohongshu_hot_notes")!.execute(
      { keyword: "k2" },
      { budget },
    );
    expect(clients.xhs).toHaveBeenCalledWith(
      { keyword: "k2" },
      { budget, signal: undefined },
    );
  });
});
