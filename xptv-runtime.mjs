import { getQuickJS } from "quickjs-emscripten";
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";

let libraries;
// 依赖也在 QuickJS 内执行。只交换 JSON，不把 Node 对象或回调传入规则。
function hostCode() {
  libraries ??= buildSync({
    stdin: {
      resolveDir: fileURLToPath(new URL(".", import.meta.url)),
      contents: `
        import * as cheerio from "cheerio/slim";
        import crypto from "crypto-js";
        globalThis.createCheerio = () => cheerio;
        globalThis.createCryptoJS = () => crypto;
        globalThis.atob = s => crypto.enc.Latin1.stringify(crypto.enc.Base64.parse(s));
        globalThis.btoa = s => crypto.enc.Base64.stringify(crypto.enc.Latin1.parse(s));
      `,
    },
    write: false, bundle: true, minify: true,
  }).outputFiles[0].text;
  return libraries + `
    const console = { log(){}, warn(){}, error(){}, info(){} };
    globalThis.argsify = value => typeof value === "string" ? JSON.parse(value) : value;
    globalThis.jsonify = JSON.stringify;
    globalThis.$config_str = "{}";
    globalThis.$print = () => {};
    globalThis.$cache = new Map();
    globalThis.$html = {
      elements(html, selector) {
        const $ = createCheerio().load(html);
        return $(selector).toArray().map(el => $.html(el));
      },
      attr(html, selector, key) { return createCheerio().load(html)(selector).first().attr(key) || ""; },
      text(html, selector) { return createCheerio().load(html)(selector).first().text().trim(); },
    };
    const requests = [], replies = [];
    function send(method, url, body, options) {
      return new Promise((resolve, reject) => {
        requests.push({method, url, body, options});
        replies.push({resolve, reject});
      });
    }
    const $fetch = {
      get: (url, options) => send("GET", url, null, options),
      post: (url, body, options) => send("POST", url, body, options),
    };
    let outcome;
    function runTask(fn, input) {
      outcome = null;
      Promise.resolve().then(() => fn(input)).then(value => {
        outcome = { value };
      }, () => { outcome = { failed: true }; });
    }
  `;
}

export async function withRule(code, request, run) {
  const engine = await getQuickJS();
  const vm = engine.newContext();
  const runtime = vm.runtime;
  runtime.setMemoryLimit(64 * 1024 * 1024);
  runtime.setMaxStackSize(1024 * 1024);
  let deadline;
  runtime.setInterruptHandler(() => Date.now() > deadline);
  function evaluate(source) {
    const result = vm.evalCode(source);
    if (result.error) {
      result.error.dispose();
      throw new Error("规则运行异常或超限");
    }
    const value = result.value;
    try {
      if (vm.typeof(value) === "string") return vm.getString(value);
    } finally {
      value.dispose();
    }
  }
  try {
    const host = hostCode();
    deadline = Date.now() + 3000;
    evaluate(host);
    evaluate(code);
    return await run(async (name, input) => {
      deadline = Date.now() + 3000;
      evaluate(`runTask(${name}, ${JSON.stringify(JSON.stringify(input))})`);
      for (let round = 0; round < 100; round++) {
        const jobs = runtime.executePendingJobs(64);
        if (jobs.error) {
          jobs.error.dispose();
          throw new Error("规则任务异常");
        }
        const state = evaluate("JSON.stringify(outcome || { request: requests.shift() })");
        if (!state || state.length > 1024 * 1024) throw new Error("规则输出异常");
        const { value, failed, request: next } = JSON.parse(state);
        if (failed) throw new Error("规则调用失败");
        if (value !== undefined) return typeof value === "string" ? JSON.parse(value) : value;
        if (!next) {
          if (jobs.value === 0) throw new Error("规则没有返回结果");
          continue;
        }
        let response;
        try {
          response = await request(next);
        } catch {
          deadline = Date.now() + 3000;
          evaluate("replies.shift().reject(new Error('请求失败'))");
          continue;
        }
        deadline = Date.now() + 3000;
        evaluate("replies.shift().resolve(JSON.parse(" + JSON.stringify(JSON.stringify(response)) + "))");
      }
      throw new Error("规则任务超限");
    });
  } finally {
    vm.dispose();
  }
}
