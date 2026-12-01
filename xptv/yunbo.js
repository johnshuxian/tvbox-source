// 云播页面结构及播放线路可能变化；本规则只返回页面中公开的直链。
const site = 'https://www.yunbo.net';
const cheerio = createCheerio();
const headers = { 'User-Agent': 'Mozilla/5.0', Referer: site + '/' };

async function getConfig() {
  return JSON.stringify({
    ver: 1,
    title: '云播TV',
    site,
    tabs: [
      { name: '电影', ext: { id: 1 } },
      { name: '剧集', ext: { id: 2 } },
      { name: '综艺', ext: { id: 3 } },
      { name: '动漫', ext: { id: 4 } },
      { name: '短剧', ext: { id: 23 } },
    ],
  });
}

// 搜索和分类共用卡片结构，但搜索页的片名位于卡片右侧。
function readCards(html) {
  const $ = cheerio.load(html);
  const list = [];
  const seen = new Set();
  $('a.public-list-exp[href^="/vod-"]').each((_, element) => {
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
      vod_year: card.attr('data-year') || card.find('a[href*="/vodsearch/year/"]').first().text().trim(),
      ext: { url: site + path },
    });
  });
  return list;
}

async function getCards(input) {
  const { id, page = 1 } = JSON.parse(input);
  const response = await $fetch.get(`${site}/vodlist/${id}-----${page > 1 ? page : ''}.html`, { headers });
  return JSON.stringify({ list: readCards(response.data) });
}

async function search(input) {
  const { text, page = 1 } = JSON.parse(input);
  const word = encodeURIComponent(text);
  const url = page > 1 ? `${site}/vodsearch/page/${page}/wd/${word}.html` : `${site}/vodsearch.html?wd=${word}`;
  const response = await $fetch.get(url, { headers });
  return JSON.stringify({ list: readCards(response.data) });
}

async function getTracks(input) {
  const { url } = JSON.parse(input);
  const response = await $fetch.get(url, { headers });
  const $ = cheerio.load(response.data);
  const titles = $('.anthology-tab .swiper-slide').map((_, element) => {
    const label = $(element).clone();
    label.find('.badge').remove();
    return label.text().trim();
  }).get();
  const list = [];
  $('.anthology-list-box').each((index, element) => {
    const tracks = [];
    $(element).find('a[href^="/play/"]').each((_, link) => {
      tracks.push({ name: $(link).text().trim(), ext: { url: site + $(link).attr('href') } });
    });
    if (tracks.length) list.push({ title: titles[index] || `线路${index + 1}`, tracks });
  });
  return JSON.stringify({ list });
}

async function getPlayinfo(input) {
  const { url } = JSON.parse(input);
  const response = await $fetch.get(url, { headers });
  const match = response.data.match(/var\s+player_\w+\s*=\s*(\{[^\n]*?\})\s*<\/script>/);
  if (!match) throw new Error('云播页面未提供播放数据');
  const player = JSON.parse(match[1]);
  let playUrl = player.url;
  if (player.encrypt === 1 || player.encrypt === '1') playUrl = decodeURIComponent(playUrl);
  if (player.encrypt === 2 || player.encrypt === '2') playUrl = decodeURIComponent(atob(playUrl));
  // 官方视频网站的网页链接不能当作视频直链，交由客户端尝试其他线路。
  if (typeof playUrl !== 'string' || !/^https?:\/\//i.test(playUrl) || !/\.(m3u8|mp4)(?:[?#]|$)/i.test(playUrl)) {
    throw new Error('该线路不是可直接播放的视频地址，请尝试其他线路');
  }
  return JSON.stringify({ urls: [playUrl], headers: [headers] });
}

