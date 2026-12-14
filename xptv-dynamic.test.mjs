import test from "node:test";
import assert from "node:assert/strict";
import { createCipheriv } from "node:crypto";
import { decideRule } from "./check-xptv.mjs";
import { readPublic } from "./xptv-http.mjs";
import { probeDynamic } from "./xptv-dynamic.mjs";

const rule = `
  async function search(input) {
    if (typeof process !== "undefined" || typeof require !== "undefined") throw Error();
    const {text} = argsify(input);
    const result = await $fetch.get("https://example.com/search");
    const $ = createCheerio().load(result.data);
    return jsonify({list: [$("a").text(), "爱情电影"].map((vod_name,id) => ({vod_name,ext:{id}}))});
  }
  function getTracks(input) {
    return {list: ["bad", "master"].map(path => ({tracks:[{ext:{path}}]}))};
  }
  function getPlayinfo(input) {
    return {urls:["https://example.com/" + argsify(input).path], headers:[{Referer:"https://example.com/"}]};
  }
`;
const response = (url, body) => ({ url, status: 200, bytes: Buffer.from(body) });

test("隔离执行搜索、切换线路、传递请求头并验证 AES-128 HLS 分片", async () => {
  const ts = Buffer.alloc(188 * 4);
  for (let i = 0; i < ts.length; i += 188) ts[i] = 0x47;
  const key = Buffer.alloc(16, 1);
  const cipher = createCipheriv("aes-128-cbc", key, Buffer.alloc(16));
  const fixtures = {
    "/search": "<a>爱情故事</a>",
    "/bad": "<html>说明页</html>",
    "/master": "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nchild/index",
    "/child/index": '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key"\n#EXTINF:5,\n1.ts',
    "/child/key": key,
    "/child/1.ts": Buffer.concat([cipher.update(ts), cipher.final()]),
  };
  const result = await probeDynamic(rule, async (url, options) => {
    if (options.media) assert.equal(options.headers.Referer, "https://example.com/");
    return response(url, fixtures[new URL(url).pathname]);
  });
  assert.equal(result.media, "HLS");
  assert.equal(result.lines, 2);
  assert.deepEqual(result.keywords, ["长安", "爱情"]);
});

test("拒绝网页冒充视频，搜索无匹配、验证页、网络异常不误删", async () => {
  const failed = await probeDynamic(rule, async url => response(url, "<a>长安</a>"));
  assert.equal(failed.status, "抽查失败");
  assert.equal(failed.matched, 2);
  assert.equal((await probeDynamic("function search(){return {list:[]}}")).status, "待确认");
  for (const text of ["captcha", "人机验证"]) {
    const result = await probeDynamic(rule, async url => response(url, text));
    assert.equal(result.status, "待确认");
  }
  const result = await probeDynamic(rule, async () => { throw Error("token=private"); });
  assert.equal(result.status, "待确认");
  assert.ok(!JSON.stringify(result).includes("private"));
});

test("只累计定时失败，成功和定时待确认会中断连续失败，新规则必须通过", () => {
  const fail = {status: "抽查失败"};
  const pass = {status: "媒体抽查通过"};
  const prior = {failures: 2};
  assert.equal(decideRule(fail, true, prior, false).failures, 2);
  assert.equal(decideRule(fail, true, prior, true).included, false);
  assert.equal(decideRule(pass, true, prior, true).failures, 0);
  assert.equal(decideRule({status: "待确认"}, true, prior, true).failures, 0);
  assert.equal(decideRule(fail, false, undefined, true).included, false);
  assert.equal(decideRule(pass, false, undefined, true).included, true);
});

test("禁止本机、私网、非常用端口和非 HTTP 请求", async () => {
  for (const url of ["http://127.1", "http://10.0.0.1", "http://[::1]", "http://example.com:8080", "file:///etc/passwd"])
    await assert.rejects(readPublic(url), /地址不支持/);
});
