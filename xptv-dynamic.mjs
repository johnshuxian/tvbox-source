import { createDecipheriv } from "node:crypto";
import { withRule } from "./xptv-runtime.mjs";
import { readPublic } from "./xptv-http.mjs";

function segment(bytes) {
  return bytes.length >= 564 && bytes[0] === 71 && bytes[188] === 71 && bytes[376] === 71 ||
    bytes.length > 256 && /^(moof|styp|ftyp|sidx)$/.test(bytes.toString("ascii", 4, 8)) && bytes.includes("mdat");
}

// HLS 只抽查第一条码率和第一段，普通 MP4 只读开头。未知加密方式不算失败。
export async function verifyMedia(address, headers, read, depth = 0) {
  if (depth > 2) throw new Error("清单嵌套过深");
  const { bytes, url } = await read(address, { headers, media: true });
  if (bytes.length >= 1024 && bytes.toString("ascii", 4, 8) === "ftyp" &&
      bytes.readUInt32BE(0) >= 16 && bytes.readUInt32BE(0) <= bytes.length &&
      (bytes.includes("moov") || bytes.includes("mdat"))) return "MP4";
  const text = bytes.toString().trim();
  if (!text.startsWith("#EXTM3U")) return null;
  const lines = text.split(/\r?\n/).map(line => line.trim());
  const index = lines.findIndex(line => line && !line.startsWith("#"));
  if (index < 0) return null;
  const prefix = lines.slice(0, index).join("\n");
  const target = new URL(lines[index], url).href;
  if (prefix.includes("#EXT-X-STREAM-INF:")) return verifyMedia(target, headers, read, depth + 1);
  if (!prefix.includes("#EXTINF:")) return null;
  if (prefix.includes("#EXT-X-BYTERANGE:")) throw new Error("暂不支持分段范围");
  const init = prefix.match(/#EXT-X-MAP:.*?URI="([^"]+)"/);
  if (init) {
    const map = await read(new URL(init[1], url).href, { headers, media: true });
    if (!map.bytes.includes("ftyp") || !map.bytes.includes("moov")) return null;
  }
  let data = (await read(target, { headers, media: true })).bytes;
  const key = prefix.split("\n").findLast(line => line.startsWith("#EXT-X-KEY:"));
  if (key && !key.includes("METHOD=NONE")) {
    const uri = key.match(/URI="([^"]+)"/)?.[1];
    if (!uri || !key.includes("METHOD=AES-128")) throw new Error("未知加密方式");
    const secret = await read(new URL(uri, url).href, { headers, media: true });
    if (secret.bytes.length !== 16) return null;
    const sequence = prefix.match(/#EXT-X-MEDIA-SEQUENCE:(\d+)/)?.[1] || "0";
    const iv = key.match(/IV=0x([a-f0-9]+)/i)?.[1] || BigInt(sequence).toString(16);
    const cipher = createDecipheriv("aes-128-cbc", secret.bytes, Buffer.from(iv.padStart(32, "0"), "hex"));
    data = cipher.update(data);
  }
  if (segment(data)) return "HLS";
  if (data.length && !/^\s*[<{]/.test(data.toString("utf8", 0, 50))) throw new Error("分片格式未识别");
  return null;
}

export async function probeDynamic(code, transport = readPublic) {
  let requests = 0, uncertain = false, matched = 0, lines = 0, resolved = 0;
  let stage = "加载";
  const start = Date.now();
  const keywords = [];
  const summary = () => ({ stage, keywords, matched, lines, resolved, requests });
  let reason = "";
  const read = async (url, options) => {
    if (++requests > 24 || Date.now() - start > 75000) throw new Error("请求超限");
    let response;
    try {
      response = await transport(url, options);
    } catch (error) {
      uncertain = true;
      reason = error.name === "TimeoutError" ? "请求超时" : "网络异常或地址不支持";
      throw error;
    }
    const sample = response.bytes.toString("utf8", 0, 8192);
    if (response.status < 200 || response.status >= 300) {
      if (![404, 410].includes(response.status)) uncertain = true;
      reason = "HTTP " + response.status;
      throw new Error("HTTP " + response.status);
    }
    if (/captcha|cf-chl-|just a moment|访问验证|人机验证|地区限制|安全验证|access denied|请求频繁/i.test(sample)) {
      uncertain = true;
      reason = "网站验证或访问受限";
      throw new Error(reason);
    }
    return response;
  };
  const request = async ({ url, method, body, options }) => {
    let response;
    try {
      response = await read(url, { method, body, headers: options?.headers });
    } catch (error) {
      uncertain = true;
      throw error;
    }
    return { status: response.status, data: response.bytes.toString(), headers: response.headers };
  };
  try {
    const media = await withRule(code, request, async call => {
      const seen = new Set();
      for (const text of ["长安", "爱情", "龙"]) {
        stage = "搜索";
        keywords.push(text);
        const { list } = await call("search", { text, page: 1 });
        if (!Array.isArray(list)) throw new Error("搜索格式不支持");
        const cards = list.filter(card => card?.ext && String(card.vod_name).includes(text));
        for (const card of cards.slice(0, 2)) {
          const id = JSON.stringify(card.ext);
          if (seen.has(id)) continue;
          seen.add(id);
          matched++;
          stage = "分集";
          let detail;
          try {
            detail = await call("getTracks", card.ext);
          } catch {
            uncertain = true;
            if (matched >= 3) return null;
            continue;
          }
          if (!Array.isArray(detail.list)) throw new Error("详情格式不支持");
          for (const group of detail.list.filter(g => g?.tracks?.[0]?.ext).slice(0, 2)) {
            lines++;
            stage = "解析";
            let play;
            try {
              play = await call("getPlayinfo", group.tracks[0].ext);
            } catch {
              uncertain = true;
              continue;
            }
            if (!Array.isArray(play?.urls)) throw new Error("播放格式不支持");
            for (const [i, address] of play.urls.slice(0, 2).entries()) {
              if (typeof address !== "string" || !/^https?:\/\//i.test(address)) continue;
              resolved++;
              stage = "媒体";
              const headers = Array.isArray(play.headers) ? play.headers[i] : play.headers;
              try {
                const format = await verifyMedia(address, headers, read);
                if (format) return format;
              } catch (error) {
                if (!/^HTTP (404|410)$/.test(error.message)) uncertain = true;
              }
            }
          }
          if (matched >= 3) return null;
        }
      }
      return null;
    });
    if (media) return { ...summary(), status: "媒体抽查通过", media };
    stage = resolved ? "媒体" : lines ? "解析" : matched ? "分集" : "搜索";
    if (uncertain || matched < 2)
      return { ...summary(), status: "待确认", error: uncertain ? reason || "请求或规则执行异常" : "匹配影片不足" };
    return { ...summary(), status: "抽查失败", error: stage + "未通过" };
  } catch {
    // 不记录第三方异常原文、临时链接、请求头或票据。
    return { ...summary(), status: "待确认", error: reason || "规则执行异常或运行环境不兼容" };
  }
}
