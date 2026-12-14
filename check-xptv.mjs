import { parse } from "acorn";

const entries = ["getConfig", "getCards", "search", "getTracks", "getPlayinfo"];

// 只解析语法树，不执行来自订阅的第三方代码。
async function inspectRule(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
    if (!response.ok) {
      await response.body?.cancel();
      return { error: "HTTP " + response.status, invalid: [404, 410].includes(response.status) };
    }
    const code = await response.text();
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
    return {};
  } catch (error) {
    return { error: error.message, invalid: error instanceof SyntaxError };
  }
}

export async function checkRules(current, previous, local) {
  const old = new Set(previous.map((site) => site.ext));
  const maintained = new Set(local.map((site) => site.ext));
  const unique = new Map();
  for (const site of [...current, ...previous, ...local]) {
    if (site?.type !== 3 || typeof site.name !== "string" || !/^https?:\/\//i.test(site.ext)) continue;
    if (!unique.has(site.ext) || maintained.has(site.ext)) unique.set(site.ext, site);
  }
  const candidates = [...unique.values()];
  const results = [];
  for (let i = 0; i < candidates.length; i += 6) {
    const batch = await Promise.all(candidates.slice(i, i + 6).map(async ({ name, ext }) => {
      const first = await inspectRule(ext);
      const last = first.error ? await inspectRule(ext) : first;
      const invalid = first.invalid && last.invalid && first.error === last.error;
      const wasIncluded = old.has(ext);
      return {
        name, ext, previous: wasIncluded,
        status: !last.error ? "静态检查通过" : invalid ? "失效" : "待确认",
        error: last.error || "",
        included: !last.error || (!invalid && (wasIncluded || maintained.has(ext))),
      };
    }));
    results.push(...batch);
  }
  return { sites: candidates.filter((_, i) => results[i].included), results };
}
