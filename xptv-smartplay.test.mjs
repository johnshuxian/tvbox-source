import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import * as cheerio from 'cheerio';

for (const [file, site, title, thumb] of [
  ['dida', 'https://www.didahd.xyz', '嘀嗒影视', 'myui-vodlist__thumb'],
  ['rebo', 'https://www.rebozj.cc', '热播之家', 'stui-vodlist__thumb'],
]) test(`${title}规则解析播放器加密地址`, async () => {
  const timestamp = '1796090477';
  const digest = crypto.createHash('md5').update(timestamp + 'RY7e48naFXPsLJC').digest('hex');
  const cipher = crypto.createCipheriv('aes-128-cbc', Buffer.from(digest.slice(16)), Buffer.from(digest.slice(0, 16)));
  const videoUrl = 'https://media.example/video.mp4?token=test';
  const encrypted = Buffer.concat([cipher.update(videoUrl), cipher.final()]).toString('base64');
  const cryptoHost = {
    MD5: value => ({ toString: () => crypto.createHash('md5').update(value).digest('hex') }),
    enc: { Utf8: { parse: value => Buffer.from(value) } },
    mode: { CBC: {} }, pad: { Pkcs7: {} },
    AES: { decrypt: (input, key, options) => ({ toString: () => {
      const dec = crypto.createDecipheriv('aes-128-cbc', key, options.iv);
      return Buffer.concat([dec.update(Buffer.from(input, 'base64')), dec.final()]).toString();
    } }) },
  };
  let post;
  const context = vm.createContext({ createCheerio: () => cheerio, createCryptoJS: () => cryptoHost, $fetch: {
    get: async url => {
      if (url.includes('/search/')) return { status: 200, data: `<a class="${thumb}" href="/detail/7.html" title="测试影片" data-original="https://example.com/poster.jpg"></a>` };
      if (url.includes('/detail/')) return { status: 200, data: '<a href="#playlist0">蓝光</a><a href="#playlist1">夸克网盘</a><div id="playlist0"><a href="/play/7-1-1.html">第1集</a></div><div id="playlist1"><a href="/play/7-2-1.html">网盘</a></div>' };
      if (url.includes('/play/')) return { status: 200, data: '<script>var player_aaaa={"url":"encrypted-ticket"}</script>' };
      if (url.includes('/static/player/artplayer/')) return { status: 200, data: `const playPageUrl="ticket";const secretKeySeed="seed";const timestamp="${timestamp}";` };
      throw new Error(`意外请求：${url}`);
    },
    post: async (url, body) => { post = { url, body }; return { status: 200, data: JSON.stringify({ code: 200, url: encrypted }) }; },
  } });
  vm.runInContext(fs.readFileSync(new URL(`./xptv/${file}.js`, import.meta.url), 'utf8'), context);
  const cards = JSON.parse(await context.search(JSON.stringify({ text: '测试' })));
  assert.equal(cards.list[0].ext.url, `${site}/detail/7.html`);
  const lines = JSON.parse(await context.getTracks(JSON.stringify(cards.list[0].ext))).list;
  assert.equal(lines.length, 1);
  assert.equal(lines[0].title, '蓝光');
  const play = JSON.parse(await context.getPlayinfo(JSON.stringify(lines[0].tracks[0].ext)));
  assert.equal(play.urls[0], videoUrl);
  assert.equal(post.body.vkey, 'ticket');
  assert.equal(post.body.signature, crypto.createHash('md5').update(String(post.body.t)).digest('hex'));
});
