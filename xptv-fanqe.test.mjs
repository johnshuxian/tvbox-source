import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as cheerio from 'cheerio';

test('番茄酱规则解析搜索、分集和两种播放票据', async () => {
  const requests = [];
  const card = '<div class="public-list-box search-box"><a class="public-list-exp" href="/index.php/vod/detail/id/42.html"><img data-src="https://example.com/poster.jpg"></a><div class="thumb-txt"><a>测试影片</a></div><a href="/index.php/vod/search/year/2024.html">2024</a></div>';
  const detail = '<div class="anthology-tab"><a class="vod-playerUrl">番茄<span class="badge">1</span></a><a class="vod-playerUrl">超清<span class="badge">1</span></a><a class="fq-4k-line">4K</a></div><div class="anthology-list-box"><a href="/index.php/vod/play/id/42/sid/1/nid/1.html">第一集</a></div><div class="anthology-list-box"><a href="/index.php/vod/play/id/42/sid/2/nid/1.html">第一集</a></div>';
  const context = vm.createContext({ createCheerio: () => cheerio, $fetch: { get: async (url, options) => {
    requests.push({ url, headers: options.headers });
    if (url.includes('/vod/search') || url.includes('/vod/show')) return { data: card };
    if (url.includes('/vod/detail/')) return { data: detail };
    if (url.includes('/sid/1/')) return { data: '<script>var player_aaaa={"from":"kkytest","url":"abc-1-1","kky":"ticket"}</script>' };
    if (url.includes('/sid/2/')) return { data: '<script>var player_aaaa={"from":"xiguam3u8","url":"na:xiguam3u8:42:1~token"}</script>' };
    if (url.includes('/noad/kky_play.php')) return { data: JSON.stringify({ code: 200, url: 'https://video.example/file?name=1.mp4', type: 'mp4' }) };
    if (url.includes('/noad/parse.php')) return { data: JSON.stringify({ code: 200, url: 'https://video.example/stream.m3u8' }) };
    throw new Error(`意外请求：${url}`);
  } } });
  vm.runInContext(fs.readFileSync(new URL('./xptv/fanqe.js', import.meta.url), 'utf8'), context);
  const cards = JSON.parse(await context.search(JSON.stringify({ text: '测试', page: 2 })));
  assert.equal(cards.list[0].vod_name, '测试影片');
  assert.equal(cards.list[0].vod_year, '2024');
  assert.match(requests[0].url, /\/search\/page\/2\/wd\//);
  const lines = JSON.parse(await context.getTracks(JSON.stringify(cards.list[0].ext))).list;
  assert.deepEqual(lines.map(line => line.title), ['番茄', '超清']);
  const kky = JSON.parse(await context.getPlayinfo(JSON.stringify(lines[0].tracks[0].ext)));
  assert.equal(kky.urls[0], 'https://video.example/file?name=1.mp4');
  assert.equal(kky.headers[0].Referer, 'https://www.douyin.com/');
  assert.equal(requests.find(request => request.url.includes('/noad/kky_play.php')).headers['X-Kky-Token'], 'ticket');
  const xg = JSON.parse(await context.getPlayinfo(JSON.stringify(lines[1].tracks[0].ext)));
  assert.equal(xg.urls[0], 'https://video.example/stream.m3u8');
});
