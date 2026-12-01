// 番茄酱页面里的播放票据会过期，每次播放时重新获取并通过站点接口换取地址。
const site = 'https://fanqe.cc';
const cheerio = createCheerio();
const userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130 Safari/537.36';
const headers = { 'User-Agent': userAgent, Referer: site + '/' };

async function request(url, options = { headers }) {
  const response = await $fetch.get(url, options);
  if (response.status >= 400) throw new Error(`番茄酱请求失败（HTTP ${response.status}）`);
  return response.data;
}

async function getConfig() {
  return JSON.stringify({
    ver: 1,
    title: '番茄酱影视',
    site,
    tabs: [
      { name: '电影', ext: { id: 1 } },
      { name: '剧集', ext: { id: 2 } },
      { name: '综艺', ext: { id: 3 } },
      { name: '动漫', ext: { id: 4 } },
    ],
  });
}

function readCards(html) {
  const $ = cheerio.load(html);
  const list = [];
  const seen = new Set();
  $('a.public-list-exp[href*="/vod/detail/id/"]').each((_, element) => {
    const link = $(element);
    const path = link.attr('href');
    if (seen.has(path)) return;
    const card = link.closest('.public-list-box');
    const name = link.attr('title') || card.find('.thumb-txt a').first().text().trim();
    if (!name) return;
    seen.add(path);
    list.push({
      vod_id: path,
      vod_name: name,
      vod_pic: link.find('img').attr('data-src') || '',
      vod_remarks: link.find('.public-list-prb').text().trim(),
      vod_year: card.find('a[href*="/vod/search/year/"]').first().text().trim(),
      ext: { url: site + path },
    });
  });
  return list;
}

async function getCards(input) {
  const { id, page = 1 } = JSON.parse(input);
  const response = await request(`${site}/index.php/vod/show/id/${id}/page/${page}.html`, { headers });
  return JSON.stringify({ list: readCards(response) });
}

async function search(input) {
  const { text, page = 1 } = JSON.parse(input);
  const word = encodeURIComponent(text);
  const url = page > 1 ? `${site}/index.php/vod/search/page/${page}/wd/${word}.html` : `${site}/index.php/vod/search.html?wd=${word}`;
  const response = await request(url, { headers });
  return JSON.stringify({ list: readCards(response) });
}

async function getTracks(input) {
  const { url } = JSON.parse(input);
  const response = await request(url, { headers });
  const $ = cheerio.load(response);
  const titles = $('.anthology-tab a.vod-playerUrl').map((_, element) => {
    const label = $(element).clone();
    label.find('.badge').remove();
    return label.text().trim();
  }).get();
  const list = [];
  $('.anthology-list-box').each((index, element) => {
    const tracks = [];
    $(element).find('a[href*="/vod/play/"]').each((_, link) => {
      tracks.push({ name: $(link).text().trim(), ext: { url: site + $(link).attr('href') } });
    });
    if (tracks.length) list.push({ title: titles[index] || `线路${index + 1}`, tracks });
  });
  return JSON.stringify({ list });
}

async function getPlayinfo(input) {
  const { url } = JSON.parse(input);
  const response = await request(url, { headers });
  const match = response.match(/var\s+player_\w+\s*=\s*(\{[^\n]*?\})\s*<\/script>/);
  if (!match) throw new Error('番茄酱页面未提供播放数据');
  const player = JSON.parse(match[1]);
  let result;
  if (/^na:(xiguam3u8|dyttm3u8):/.test(player.url)) {
    const exchange = await request(`${site}/noad/parse.php?t=${encodeURIComponent(player.url)}`, { headers: { ...headers, Referer: url } });
    result = JSON.parse(exchange);
  } else if (/^kky/.test(player.from)) {
    const exchange = await request(`${site}/noad/kky_play.php?vid=${encodeURIComponent(player.url)}`, {
      headers: { ...headers, Referer: url, 'X-Kky-Token': player.kky || '' },
    });
    result = JSON.parse(exchange);
  } else {
    result = { code: 200, url: player.url };
  }
  if (result.code !== 200 || !/^https?:\/\//i.test(result.url || '')) throw new Error('番茄酱线路暂时无法解析');
  // 番茄线路的抖音 CDN 会拒绝 fanqe.cc 的 Referer，使用视频平台来源。
  const playHeaders = /^kky/.test(player.from) ? { 'User-Agent': userAgent, Referer: 'https://www.douyin.com/' } : headers;
  return JSON.stringify({ urls: [result.url], headers: [playHeaders] });
}
