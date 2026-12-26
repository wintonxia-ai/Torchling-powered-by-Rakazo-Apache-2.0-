import {
  AI_PRIVACY_URL,
  integrationPageUrl,
  SELF_HOST_URL,
  SUBMIT_PLUGIN_URL,
  TORCHLING_PUBLIC_LINKS,
} from "@rakazo/contracts";
import {
  expandSkillReferencesInPrompt,
  formatSkillsCatalogInstruction,
  parseSkillMd,
  skillCatalogLine,
} from "@rakazo/core";
import { describe, expect, it } from "vitest";
import { BUILTIN_AGENT_SKILLS, RAKAZO_DOCS_URLS } from "./builtin-skills.prompt.js";
import { builtinAgentSkillRecords } from "./skill-tools.js";

const records = builtinAgentSkillRecords();

describe("内置技能目录", () => {
  it("保留常用办公技能和选装索引，未授权建模不可见", () => {
    expect(records.map(({ id, name }) => [id, name])).toEqual([
      ["builtin:torchling:guide", "炬灵使用指南"],
      ["builtin:office:meeting-minutes", "会议纪要与行动项提炼"],
      ["builtin:office:email-draft", "对外邮件与公函起草"],
      ["builtin:office:status-report", "周报月报与向上汇报"],
      ["builtin:office:task-breakdown", "需求澄清与任务拆解"],
      ["builtin:office:research-verify", "多源资料调研与证据核验"],
      ["builtin:office:table-reconcile", "表格数据核对与对账分析"],
      ["builtin:torchling:humanizer-zh", "中文表达润色"],
      ["builtin:office:copywriting-dual", "文案撰写与双版成稿改写"],
      ["builtin:office:compliance-review", "制度合同与合规风险初审"],
      ["builtin:office:qa-checklist", "问题复现与质量验收清单"],
      ["builtin:office:plan-review", "方案与变更独立审校"],
      ["builtin:office:help-guide-writer", "操作指南写作"],
      ["builtin:office:live-meeting", "在线会议"],
      ["builtin:office:sales-visit-review", "客户拜访与销售跟进复盘"],
      ["builtin:office:resume-screen-interview", "招聘简历快筛与实操面试题生成"],
      ["builtin:office:ppt-publication-deck", "演示文稿与出版物级汇报页"],
      ["builtin:torchling:expert-panel-debate", "专家开会 · 多视角论证会"],
      ["builtin:torchling:dual-bot-red-blue-review", "双助手正向执行 × 反向审查（红蓝对抗）"],
      ["builtin:torchling:owner-plain-briefing", "向老板汇报大白话模板"],
      ["builtin:torchling:quote-contract-quick-audit", "报价单与合同风险快审"],
      ["builtin:torchling:engineering-standard", "软件工程开发标准"],
      ["builtin:torchling:ui-craft-standard", "界面美术与交互设计标准"],
      ["builtin:torchling:qa-five-gate-testing", "独立质量测试与五关验收"],
      ["builtin:torchling:security-compliance-audit", "安全与合规边界审计"],
    ]);
    expect(builtinAgentSkillRecords(["sculta"]).at(-1)?.id).toBe(
      "builtin:office:sculta-3d-parametric-cad",
    );
    const index = ["task-breakdown", "meeting-minutes"]
      .map((id) => skillCatalogLine(records.find((s) => s.id.endsWith(id))!))
      .join("\n");
    expect(index.length).toBeLessThanOrEqual(500);
    const prompt = formatSkillsCatalogInstruction(records);
    for (const line of index.split("\n")) expect(prompt).toContain(line);
    expect(prompt).toContain("skill_read");
    expect(prompt).toBe(formatSkillsCatalogInstruction(builtinAgentSkillRecords()));
    expect(prompt).not.toMatch(/https:|builtin:|SKILL.md|Interrogate|Rakazo/);
    for (const skill of records) {
      const parsed = parseSkillMd(skill.content);
      if ("error" in parsed) throw new Error(parsed.error);
      expect(parsed.name).toBe(skill.name);
      if (skill.id === "builtin:office:live-meeting") {
        expect(parsed.description).toBe(
          "仅在主人手动触发后，根据会议听记和本空间授权资料生成口播摘要与文字卡片",
        );
        expect(parsed.body).toContain("未收到主人手动请求时保持静默");
        expect(parsed.body).toMatch(/spoken_summary[\s\S]+visual_card/);
      } else {
        expect(parsed.description.length).toBeLessThanOrEqual(30);
        expect(parsed.body).toMatch(/1\.[\s\S]+2\./);
      }
      expect(prompt).not.toContain(parsed.body);
      for (const prefix of ["@", "/"]) {
        const forced = expandSkillReferencesInPrompt(`${prefix}${skill.name}\n处理材料`, records);
        expect(forced).toContain("skill_read");
        expect(forced).not.toContain(parsed.body);
        expect(expandSkillReferencesInPrompt(forced, records)).toBe(forced);
      }
    }
    expect(expandSkillReferencesInPrompt("你好", records)).toBe("你好");
  });

  it("旧快照的中英文旧引用只读一次", () => {
    const records = builtinAgentSkillRecords().map((x) => ({
      ...x,
      id:
        x.id === "builtin:torchling:guide"
          ? "builtin:Rakazo"
          : x.id === "builtin:office:plan-review"
            ? "builtin:Interrogate"
            : x.id,
    }));
    const result = expandSkillReferencesInPrompt(
      "@Interrogate @~interrogate @方案与变更独立审校，核对",
      records,
    );
    expect(result.match(/skill_read/g)).toHaveLength(1);
    expect(result).toContain("方案与变更独立审校");
    expect(result).not.toContain("@");
    for (const name of ["Torchling", "Rakazo", "炬灵使用指南"]) {
      expect(expandSkillReferencesInPrompt(`/${name}\n入口`, records)).toContain("炬灵使用指南");
    }
  });

  it("文档和登录地址只指向炬灵，不回落至旧站或扩大授权范围", () => {
    const docs = "https://www.torchling.com/explore/";
    expect(TORCHLING_PUBLIC_LINKS).toEqual({
      enterprise: "https://www.torchling.com",
      signIn: "https://www.torchling.com/sign-in",
      explore: docs,
    });
    for (const link of [
      AI_PRIVACY_URL,
      SELF_HOST_URL,
      SUBMIT_PLUGIN_URL,
      integrationPageUrl("test"),
      ...RAKAZO_DOCS_URLS,
    ])
      expect(link).toBe(docs);
    const content = BUILTIN_AGENT_SKILLS.map((s) => s.content).join("\n");
    expect(content.match(/https?:\/\/\S+/g)).toEqual([docs, TORCHLING_PUBLIC_LINKS.signIn]);
    expect(content).not.toMatch(/rakazo|yansheng99|interrogate/i);
    expect(content).not.toMatch(
      /大庆|D6\s*302|shanghai-web|192\.168\.|100\.\d+\.\d+\.\d+|夏总|\bxwt\b|滑台|开发甲|员工甲|测试甲/i,
    );
  });
});
