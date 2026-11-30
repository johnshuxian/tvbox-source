import fs from "node:fs/promises";
import { load } from "cheerio";

const indexUrl = "https://www.zzzypro.com/";

// 只读取 term-6 影视分类，避免把相邻分类及页面底部的推荐链接混入候选。
export function parseIndex(html, base = indexUrl) {
  const $ = load(html);
  const cards = $("#term-6").closest(".d-flex.flex-fill").next(".row").find(".url-card a.card");
  const pages = new Map();
  cards.each((_index, element) => {
    const href = $(element).attr("href");
    const name = $(element).find("strong").first().text().trim();
    if (!href || !name) return;
    const url = new URL(href, base);
    if (url.origin === new URL(base).origin && /^\/sites\/\d+\.html$/.test(url.pathname)) {
      pages.set(url.href, { name, url: url.href });
    }
  });
  return [...pages.values()];
}

export function parseDetail(html, name) {
  const $ = load(html);
  const detail = $("#site-detail");
  const text = [detail.text(), ...detail.find("a[href]").map((_i, a) => $(a).attr("href")).get()].join("\n");
  const sites = new Map();
  for (const raw of text.match(/https?:\/\/[^\s<>"'，。；、（）\[\]]+/gi) || []) {
    try {
      const url = new URL(raw.replace(/[),;]+$/, ""));
      // 仅提取详情明确给出的 VOD 接口，XML 地址转换为同一接口的 JSON 输出。
      if (!/\/provide\/vod(?:\/|$)/i.test(url.pathname) &&
          !/\/(?:[a-z0-9_]*api[a-z0-9_]*|json)\.php$/i.test(url.pathname)) continue;
      url.pathname = url.pathname.replace(/\/at\/xml(?=\/|$)/i, "/at/json");
      if (url.searchParams.get("at")?.toLowerCase() === "xml") url.searchParams.set("at", "json");
      for (const key of ["ac", "wd", "ids", "pg"]) url.searchParams.delete(key);
      url.hash = "";
      sites.set(url.href, { name, type: 1, api: url.href });
    } catch {
      // 详情页可能包含不完整的示例地址，跳过即可。
    }
  }
  return [...sites.values()];
}

export async function updateZzzypro(cachePath = "zzzypro-candidates.json", url = indexUrl) {
  let previous = [];
  try { previous = JSON.parse(await fs.readFile(cachePath, "utf8")).pages || []; } catch {}
  const fetchText = async (url) => {
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.text();
  };
  let pages;
  try {
    pages = parseIndex(await fetchText(url), url);
    if (!pages.length) throw new Error("影视分类为空或网页结构已变化");
  } catch (error) {
    console.warn(`资源站导航读取失败：${error.message}，使用上次候选`);
    return previous.flatMap((page) => page.sites || []);
  }
  const previousByUrl = new Map(previous.map((page) => [page.url, page]));
  const updated = [];
  for (let i = 0; i < pages.length; i += 5) {
    const batch = pages.slice(i, i + 5);
    updated.push(...await Promise.all(batch.map(async (page) => {
      try {
        const sites = parseDetail(await fetchText(page.url), page.name);
        if (!sites.length) throw new Error("没有识别到 VOD 接口");
        return { ...page, sites };
      } catch (error) {
        console.warn(`详情读取失败：${page.name}：${error.message}`);
        return { ...page, sites: previousByUrl.get(page.url)?.sites || [] };
      }
    })));
  }
  const sites = updated.flatMap((page) => page.sites);
  if (sites.length) {
    await fs.writeFile(cachePath, `${JSON.stringify({ pages: updated }, null, 2)}\n`, "utf8");
  }
  console.log(`资源站导航：${pages.length} 个详情页，提取 ${sites.length} 个接口候选`);
  return sites;
}
