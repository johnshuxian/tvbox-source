import { lookup } from "node:dns";
import { Agent } from "undici";
import ipaddr from "ipaddr.js";

// 在连接时检查实际解析的地址，每次跳转也重新校验。只支持公网 IPv4。
function publicAddress(ip) {
  return ipaddr.IPv4.isValid(ip) && ipaddr.parse(ip).range() === "unicast";
}
const dispatcher = new Agent({ connect: {
  family: 4,
  lookup(host, options, done) {
    lookup(host, { family: 4 }, (error, address) => {
      if (error || !publicAddress(address)) return done(new Error("地址不可用"));
      done(null, options.all ? [{ address, family: 4 }] : address, 4);
    });
  },
} });

export async function readPublic(address, { method = "GET", headers = {}, body, media = false } = {}) {
  let url = new URL(address);
  const signal = AbortSignal.timeout(10000);
  const safe = new Headers();
  for (const [key, value] of Object.entries(headers || {})) {
    if (/^(user-agent|referer|origin|accept|content-type|x-[\w-]+|cookie|authorization)$/i.test(key))
      safe.set(key, String(value));
  }
  if (media) safe.set("Range", "bytes=0-131071");
  if (method !== "POST") {
    method = "GET";
    body = undefined;
  } else if (typeof body !== "string") {
    if (safe.get("content-type")?.includes("urlencoded")) body = new URLSearchParams(body).toString();
    else {
      if (!safe.has("content-type")) safe.set("content-type", "application/json");
      body = JSON.stringify(body);
    }
  }
  for (let i = 0; i < 5; i++) {
    if (!["http:", "https:"].includes(url.protocol) || url.port || url.username || url.password ||
        url.hostname.includes(":") || (ipaddr.isValid(url.hostname) && !publicAddress(url.hostname)))
      throw new Error("地址不支持");
    const response = await fetch(url.href, { method, headers: safe, body, dispatcher, signal, redirect: "manual" });
    const { status } = response;
    if ([301,302,303,307,308].includes(status) && response.headers.has("location")) {
      await response.body?.cancel();
      const next = new URL(response.headers.get("location"), url);
      if (status === 303 || (method === "POST" && [301,302].includes(status))) {
        method = "GET";
        body = undefined;
      }
      if (next.origin !== url.origin) {
        if (body) throw new Error("不支持跨站提交");
        for (const key of [...safe.keys()]) if (!/^(range|referer|user-agent|accept)$/i.test(key)) safe.delete(key);
      }
      url = next;
      continue;
    }
    const chunks = [];
    let size = 0;
    const limit = media ? 131072 : 2 * 1024 * 1024;
    if (response.body) for await (const chunk of response.body) {
      chunks.push(chunk.subarray(0, limit - size));
      size += chunk.length;
      if (size >= limit) {
        if (!media) throw new Error("响应超限");
        break;
      }
    }
    return { status, url: url.href, bytes: Buffer.concat(chunks), headers: Object.fromEntries(response.headers) };
  }
  throw new Error("跳转过多");
}
