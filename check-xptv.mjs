import { probeDynamic } from "./xptv-dynamic.mjs";
import { readPublic } from "./xptv-http.mjs";
import { parse } from "acorn";

const entries = ["getConfig", "getCards", "search", "getTracks", "getPlayinfo"];

// 静态检查通过后，使用同一份代码进行隔离检测。
async function inspectRule(url) {
  try {
    const response = await readPublic(url);
    if (response.status !== 200) {
      return { error: "HTTP " + response.status, invalid: [404, 410].includes(response.status) };
    }
    const code = response.bytes.toString();
    if (!code.trim() || /^\s*</.test(code)) return { error: "响应为空或疑似网页" };
    if (/^\s*(?:Bad Gateway|Service Unavailable|Gateway Timeout|Access Denied|Too Many Requests)/i.test(code)) {
      return { error: "疑似网关错误" };
    }
    const names = new Set();
    for (const node of parse(code, { ecmaVersion: "latest" }).body) {
      if (node.type === "FunctionDeclaration") names.add(node.id.name);
      if (node.type === "VariableDeclaration") {
        for (const item of node.declarations) names.add(item.id.name);
      }
      if (node.expression?.type === "AssignmentExpression") {
        const target = node.expression.left;
        names.add(target.name || target.property?.name);
      }
    }
    const missing = entries.filter((name) => !names.has(name));
    // 动态注册或混淆脚本可能无法静态识别，不能据此删除旧规则。
    if (missing.length) return { error: "未识别入口 " + missing.join(", ") };
    return { code };
  } catch (error) {
    return { error: error.message, invalid: error instanceof SyntaxError };
  }
}

export function decideRule(result, previous, prior, scheduled) {
  const passed = result.status === "媒体抽查通过";
  let failures = prior?.failures || 0;
  if (passed || (scheduled && result.status === "待确认")) failures = 0;
  else if (scheduled) failures = Math.min(3, failures + 1);
  return { ...result, failures, included: passed || (previous && failures < 3) };
}

export async function checkRules(current, previous, local, history = []) {
  const prior = new Map(history.map(item => [item.ext, item]));
  const scheduled = process.env.GITHUB_EVENT_NAME === "schedule";
  const old = new Set(previous.map((site) => site.ext));
  const maintained = new Set(local.map((site) => site.ext));
  const unique = new Map();
  for (const site of [...current, ...previous, ...local]) {
    if (site?.type !== 3 || typeof site.name !== "string" || !/^https?:\/\//i.test(site.ext)) continue;
    if (!unique.has(site.ext) || maintained.has(site.ext)) unique.set(site.ext, site);
  }
  const candidates = [...unique.values()];
  const results = [];
  for (let i = 0; i < candidates.length; i += 4) {
    const batch = await Promise.all(candidates.slice(i, i + 4).map(async ({ name, ext }) => {
      const first = await inspectRule(ext);
      const last = first.error ? await inspectRule(ext) : first;
      const invalid = first.invalid && last.invalid && first.error === last.error;
      const wasIncluded = old.has(ext);
      const result = last.error
        ? { stage: "下载或语法", status: invalid ? "失效" : "待确认", error: last.error }
        : await probeDynamic(last.code);
      return {
        name, ext, previous: wasIncluded,
        ...decideRule(result, wasIncluded, prior.get(ext), scheduled),
      };
    }));
    results.push(...batch);
  }
  return { sites: candidates.filter((_, i) => results[i].included), results };
}
