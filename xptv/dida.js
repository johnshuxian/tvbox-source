// 嘀嗒影视和热播之家使用同一套播放器；修改解密流程时请同步两份规则。
const site = 'https://www.didahd.xyz';
const title = '嘀嗒影视';
const cheerio = createCheerio();
const crypto = createCryptoJS();
const headers = { 'User-Agent': 'Mozilla/5.0', Referer: site + '/' };

async function request(url) {
  const response = await $fetch.get(url, { headers });
  if (response.status >= 400) throw new Error(`${title}请求失败（HTTP ${response.status}）`);
  return response.data;
}

async function getConfig() {
  return JSON.stringify({ title, site, ver: 1, tabs: [
    { name: '最近更新', ext: { id: 0 } },
    { name: '电影', ext: { id: 1 } },
    { name: '剧集', ext: { id: 2 } },
    { name: '纪录片', ext: { id: 3 } },
    { name: '动漫', ext: { id: 4 } },
    { name: '综艺', ext: { id: 5 } },
  ] });
}

function readCards(html) {
  const $ = cheerio.load(html);
  const list = [];
  const seen = new Set();
  $('a.myui-vodlist__thumb[href^="/detail/"], a.stui-vodlist__thumb[href^="/detail/"]').each((_, element) => {
    const link = $(element);
    const path = link.attr('href');
    const name = link.attr('title');
    if (!name || seen.has(path)) return;
    seen.add(path);
    list.push({ vod_id: path, vod_name: name, vod_pic: link.attr('data-original') || link.find('img').attr('data-original') || link.find('img').attr('src') || '', vod_remarks: link.find('.pic-text').text().trim(), ext: { url: site + path } });
  });
  return list;
}

async function search(input) {
  const { text, page = 1 } = JSON.parse(input);
  const word = encodeURIComponent(text);
  const url = page > 1 ? `${site}/search/${word}----------${page}---.html` : `${site}/search/-------------.html?wd=${word}`;
  return JSON.stringify({ list: readCards(await request(url)) });
}

async function getCards(input) {
  const { id, page = 1 } = JSON.parse(input);
  // 站点 /show/ 路径会触发验证，分类首页及其 page 参数可直接浏览。
  const html = await request(`${site}/type/${id}.html?page=${page}`);
  const $ = cheerio.load(html);
  const items = $('.myui-panel-box > .myui-panel_bd > ul.myui-vodlist').first();
  const pages = $('.myui-page').text().match(/\d+\s*\/\s*(\d+)/);
  // 无结果时网页会推荐其他影片，只读取当前分类的主列表。
  return JSON.stringify({ list: readCards($.html(items) || ''), pagecount: pages ? Number(pages[1]) : page });
}

async function getTracks(input) {
  const { url } = JSON.parse(input);
  const $ = cheerio.load(await request(url));
  const list = [];
  $('a[href^="#playlist"]').each((_, element) => {
    const tab = $(element);
    const name = tab.text().trim();
    // 网盘分享页不是视频直链，当前客户端无法作为剧集播放。
    if (/网盘|夸克|百度|pikpak/i.test(name)) return;
    const tracks = [];
    $(tab.attr('href')).find('a[href^="/play/"]').each((_, link) => {
      tracks.push({ name: $(link).text().trim(), ext: { url: site + $(link).attr('href') } });
    });
    if (tracks.length) list.push({ title: name, tracks });
  });
  return JSON.stringify({ list });
}

async function getPlayinfo(input) {
  const { url } = JSON.parse(input);
  const html = await request(url);
  const playerMatch = html.match(/var\s+player_\w+\s*=\s*(\{[^\n]*?\})\s*<\/script>/);
  if (!playerMatch) throw new Error('页面未提供播放数据');
  const player = JSON.parse(playerMatch[1]);
  const iframe = await request(`${site}/static/player/artplayer/?url=${encodeURIComponent(player.url)}`);
  const vkey = iframe.match(/const\s+playPageUrl\s*=\s*("[^"]*")/);
  const code = iframe.match(/const\s+secretKeySeed\s*=\s*("[^"]*")/);
  const timestamp = iframe.match(/const\s+timestamp\s*=\s*("[^"]*")/);
  if (!vkey || !code || !timestamp) throw new Error('播放页未返回完整的解析参数');
  const t = Math.floor(Date.now() / 1000);
  const response = await $fetch.post('https://hd.ticktockwow.com/smartplay-cache/api/webvideo_ty.php', {
    vkey: JSON.parse(vkey[1]), code: JSON.parse(code[1]), t,
    signature: crypto.MD5(String(t)).toString(),
  }, { headers: { ...headers, 'Content-Type': 'application/json', Origin: site } });
  if (response.status >= 400) throw new Error(`播放解析失败（HTTP ${response.status}）`);
  const data = JSON.parse(response.data);
  if (data.code !== 200 || typeof data.url !== 'string') throw new Error('播放解析未返回地址');
  // 播放器使用页面时间戳生成 AES-CBC 密钥和 IV；每次获取页面后重新计算。
  const digest = crypto.MD5(JSON.parse(timestamp[1]) + 'RY7e48naFXPsLJC').toString();
  const key = crypto.enc.Utf8.parse(digest.slice(16));
  const iv = crypto.enc.Utf8.parse(digest.slice(0, 16));
  const video = crypto.AES.decrypt(data.url, key, { iv, mode: crypto.mode.CBC, padding: crypto.pad.Pkcs7 }).toString(crypto.enc.Utf8);
  if (!/^https?:\/\//i.test(video)) throw new Error('播放地址解密失败');
  return JSON.stringify({ urls: [video], headers: [{ 'User-Agent': 'Mozilla/5.0' }] });
}
