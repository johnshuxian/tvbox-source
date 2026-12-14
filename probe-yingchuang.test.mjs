import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseIndex, parseDetail } from "./zzzypro.mjs";

test("只提取影视分类详情中的 VOD 接口，并转换 XML 地址", () => {
  const html = `<div class="d-flex flex-fill"><i id="term-6"></i></div><div class="row"><div class="url-card"><a class="card" href="/sites/1.html"><strong>影视</strong></a></div></div><div class="d-flex flex-fill"><i id="term-5"></i></div><div class="row"><div class="url-card"><a class="card" href="/sites/2.html"><strong>其他</strong></a></div></div>`;
  assert.deepEqual(parseIndex(html, "https://example.com/"), [{ name: "影视", url: "https://example.com/sites/1.html" }]);
  const detail = `<article id="site-detail">XML：https://api.example.com/api.php/provide/vod/at/xml/；https://api.example.com/provide/vod/?at=xml；<a href="https://api.example.com/api.php/provide/vod/?ac=list">JSON</a> https://example.com/inc/ldg_api_all.php https://example.com/other</article>`;
  assert.deepEqual(parseDetail(detail, "影视"), [
    { name: "影视", type: 1, api: "https://api.example.com/api.php/provide/vod/at/json/" },
    { name: "影视", type: 1, api: "https://api.example.com/provide/vod/?at=json" },
    { name: "影视", type: 1, api: "https://example.com/inc/ldg_api_all.php" },
    { name: "影视", type: 1, api: "https://api.example.com/api.php/provide/vod/" },
  ]);
});

test("CMS 旧源优先和故障切换，XPTV 复检去重、剔除失效规则和订阅失败保护", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "yingchuang-test-"));
  let failGeneral = false;
  let failBackup = false;
  const validRule = `
    function getConfig(){} function getCards(){}
    function search(){return {list:[{vod_name:"长安",ext:{id:1}}]}}
    function getTracks(){return {list:[{tracks:[{ext:{id:1}}]}]}}
    function getPlayinfo(){return {urls:["https://media.example/test.mp4"]}}
  `;
  let rules = ["rule.js", "old.js", "gone.js", "slow.js"];
  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://localhost");
    response.setHeader("content-type", "application/json");
    if (url.pathname === "/base") {
      response.end(JSON.stringify({ sites: rules.map((file) => ({ name: file, type: 3, ext: "https://rules.example/" + file })) }));
    } else if (url.pathname.endsWith(".js")) {
      if (url.pathname === "/bad.js") return response.end("function (");
      if (url.pathname === "/missing.js") return response.end("// function search(){}");
      if (rules.includes("new.js") && url.pathname === "/gone.js") return response.writeHead(410).end();
      if (rules.includes("new.js") && url.pathname === "/slow.js") return response.writeHead(503).end();
      response.end(validRule);
    } else if (url.pathname === "/index") {
      response.end(`<div class="d-flex flex-fill"><i id="term-6"></i></div><div class="row"><div class="url-card"><a class="card" href="/sites/1.html"><strong>导航站</strong></a></div></div>`);
    } else if (url.pathname === "/sites/1.html") {
      response.end(`<article id="site-detail">${base}/api.php/provide/vod/at/xml/</article>`);
    } else if (url.pathname === "/cms" || url.pathname.startsWith("/api.php/provide/vod")) {
      if (failBackup && url.pathname.includes("/from/")) return response.writeHead(503).end();
      if (failGeneral && !url.pathname.includes("/from/")) return response.writeHead(503).end();
      response.end(JSON.stringify(url.searchParams.has("ac")
        ? { list: [{ vod_id: 1, vod_name: "长安", vod_play_url: "第一集$https://example.com/video.m3u8" }] }
        : { class: [{ type_name: "电影" }] }));
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const script = fileURLToPath(new URL("./probe-yingchuang.mjs", import.meta.url));
  const input = path.join(dir, "input.json");
  const output = path.join(dir, "vod.json");
  // 本地模拟仓库维护的四条远程规则，避免测试依赖 GitHub。
  const mock = `
    const request = fetch;
    globalThis.fetch = async (url, options) => {
      if (url.startsWith("https://raw.githubusercontent.com/")) return new Response(${JSON.stringify(validRule)});
      if (url.startsWith("https://rules.example/")) return request(url.replace("https://rules.example", "${base}"));
      if (url.startsWith("https://media.example/")) {
        const data = Buffer.alloc(2048);
        data.writeUInt32BE(24);
        data.write("ftyp", 4);
        data.write("mdat", 28);
        return new Response(data);
      }
      return request(url, options);
    };`;
  const run = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", "data:text/javascript," + encodeURIComponent(mock), script, input, output], {
      env: { ...process.env, GITHUB_EVENT_NAME: "schedule", YINGCHUANG_XPTV_SUBSCRIPTION: `${base}/base`, YINGCHUANG_ZZZYPRO_URL: `${base}/index`, YINGCHUANG_ZZZYPRO_CACHE: path.join(dir, "cache.json") },
      stdio: "ignore",
    });
    child.on("error", reject);
    child.on("close", resolve);
  });
  try {
    await writeFile(input, JSON.stringify({ sites: [
      { name: "CMS 备用", type: 1, api: `${base}/api.php/provide/vod/from/line` },
      { name: "不兼容的 TVBox 规则", type: 3, ext: `${base}/tvbox.js` },
    ] }));
    assert.equal(await run(), 0);
    const result = JSON.parse(await readFile(output, "utf8"));
    assert.deepEqual(result.sources, [
      { name: "导航站", url: `${base}/api.php/provide/vod/at/json/`, isAdult: false },
    ]);
    assert.deepEqual(result.sites.map((site) => site.name), ["rule.js", "old.js", "gone.js", "slow.js", "云播TV", "番茄酱影视", "嘀嗒影视", "热播之家"]);
    assert.equal(result.sites[4].ext, "https://raw.githubusercontent.com/johnshuxian/tvbox-source/main/xptv/yunbo.js");
    assert.equal(result.sites[5].ext, "https://raw.githubusercontent.com/johnshuxian/tvbox-source/main/xptv/fanqe.js");
    rules = ["new.js", "new.js", "bad.js", "missing.js", "rule.js"];
    failGeneral = true;
    assert.equal(await run(), 0);
    const fallback = JSON.parse(await readFile(output, "utf8"));
    assert.deepEqual(fallback.sites.map((site) => site.name), [
      "new.js", "rule.js", "old.js", "gone.js", "slow.js", "云播TV", "番茄酱影视", "嘀嗒影视", "热播之家",
    ]);
    const { xptv } = JSON.parse(await readFile(path.join(dir, "vod.report.json"), "utf8"));
    assert.equal(xptv.find((item) => item.name === "bad.js").status, "失效");
    assert.equal(xptv.find((item) => item.name === "slow.js").status, "待确认");
    assert.deepEqual(fallback.sources, [
      { name: "CMS 备用", url: `${base}/api.php/provide/vod/from/line`, isAdult: false },
    ]);
    // 上游移除备用接口且综合接口恢复，仍优先保留复检通过的旧地址。
    failGeneral = false;
    await writeFile(input, JSON.stringify({ sites: [] }));
    assert.equal(await run(), 0);
    assert.deepEqual(JSON.parse(await readFile(output, "utf8")).sources, fallback.sources);
    const report = async () => JSON.parse(await readFile(path.join(dir, "vod.report.json"), "utf8"));
    assert.equal((await report()).summary.retained, 1);
    assert.equal((await report()).xptv.find(item => item.name === "gone.js").failures, 2);

    failBackup = true;
    assert.equal(await run(), 0);
    assert.deepEqual(JSON.parse(await readFile(output, "utf8")).sources, result.sources);
    const replaced = await report();
    assert.equal(replaced.summary.retained, 0);
    assert.equal(replaced.xptv.find(item => item.name === "gone.js").included, false);
    assert.equal(replaced.xptv.find(item => item.name === "slow.js").included, true);
    assert.deepEqual(replaced.results[0].attempts.map((item) => [item.previous, item.status]), [
      [true, "不可用"], [false, "可用"],
    ]);
    const before = await readFile(output, "utf8");
    server.removeAllListeners("request");
    server.on("request", (_req, res) => res.writeHead(503).end());
    assert.notEqual(await run(), 0);
    assert.equal(await readFile(output, "utf8"), before);
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
});
