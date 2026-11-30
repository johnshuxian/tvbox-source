import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

test("仅合并 TVBox CMS 和指定的 XPTV 规则，规则订阅失败时保留旧结果", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "yingchuang-test-"));
  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://localhost");
    response.setHeader("content-type", "application/json");
    if (url.pathname === "/base") {
      response.end(JSON.stringify({ sites: [{ name: "XPTV", type: 3, ext: `${base}/rule.js` }] }));
    } else if (url.pathname === "/cms") {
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
  const run = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, input, output], {
      env: { ...process.env, YINGCHUANG_XPTV_SUBSCRIPTION: `${base}/base` },
      stdio: "ignore",
    });
    child.on("error", reject);
    child.on("close", resolve);
  });
  try {
    await writeFile(input, JSON.stringify({ sites: [
      { name: "CMS", type: 1, api: `${base}/cms` },
      { name: "不兼容的 TVBox 规则", type: 3, ext: `${base}/tvbox.js` },
    ] }));
    assert.equal(await run(), 0);
    const result = JSON.parse(await readFile(output, "utf8"));
    assert.deepEqual(result.sources, [{ name: "CMS", url: `${base}/cms`, isAdult: false }]);
    assert.deepEqual(result.sites.map((site) => site.name), ["XPTV"]);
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
