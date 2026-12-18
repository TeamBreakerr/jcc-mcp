import { createHash } from 'node:crypto';

const root = 'https://game.gtimg.cn/images/lol/act/jkzlk/js';
const indexURL = root + '/config/versiondataconfig.js';
const configURL = 'https://jcc.qq.com/data-js/basicConfig.js';
const compURL = 'https://www.dataj.cc/comp';
const newsURL = 'https://apps.game.qq.com/cmc/cross?serviceId=283&source=JK_gw&tagids=116054&typeids=1&logic=and&start=0&limit=25';
const cache = new Map();

// Only public responses enter this short-lived cache. Never execute downloaded JS.
async function read(url, json = true, key = url) {
  if (cache.get(key)?.until > Date.now()) return cache.get(key).value;
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw Error(new URL(url).hostname + ' HTTP ' + response.status);
  const text = await response.text();
  const value = json ? JSON.parse(text) : text;
  cache.set(key, { value, until: Date.now() + 300000 });
  if (cache.size > 80) cache.delete(cache.keys().next().value);
  return value;
}

export function current(config, versions) {
  const field = name => config.match(new RegExp('^\\s*var\\s+' + name + '\\s*=\\s*["\']([\\w]+)', 'm'))?.[1];
  const mode = field('mode'), season = field('season');
  const matches = versions.filter(v => v.mode === mode && v.season === season && +v.is_newest_version === 1);
  if (matches.length !== 1) throw Error('腾讯官网配置与版本索引不一致，暂不推断当前版本');
  const path = config.split('\n').find(line => line.trim().startsWith("'" + field('id') + "':") && line.includes('lineup_detail_total.json'));
  const lineup = path?.split('`')[1]?.replace('${channel}', field('channel'));
  return { ...matches[0], lineup };
}

async function version() {
  return current(...await Promise.all([read(configURL, false), read(indexURL)]));
}
function source(v) {
  return { season: v.name, resourceVersion: v.version, versionIndex: indexURL };
}
const types = { hero: 'hero', equipment: 'equip', augment: 'hex', job: 'job', race: 'race' };
async function catalog(v, kind) {
  const path = v[types[kind] + 'url'];
  if (!/^\/[\w./-]+\.js$/.test(path) || path.includes('..')) throw Error('官网资料地址已变更');
  const result = await read(root + path);
  if (result.version !== v.version || !result.data) throw Error('官网数据版本不一致');
  return result;
}

// 当前赛季的原始资料：hero、equipment、augment、job、race。
export async function catalogData(kind) {
  const v = await version();
  return {version: v.version, season: v.name, data: Object.values((await catalog(v, kind)).data)};
}

// Current-season item names keyed by the numeric item ID that battle records use.
export async function equipmentNames() {
  const file = await catalog(await version(), 'equipment');
  return Object.fromEntries(Object.values(file.data).map(e => [String(e.id), e.name]));
}

// 云顶之弈（英雄联盟端游）的当前赛季资料：chess、equip、hex、race、job。英文 ID 与 Riot 资料一致。
const tftRoot = 'https://game.gtimg.cn/images/lol/act/img/tft/js';
export async function tftData(kind) {
  if (!['chess','equip','hex','race','job'].includes(kind)) throw Error('未知的云顶之弈资料类型');
  const file = await read(`${tftRoot}/${kind}.js`);
  return {version:file.version, season:file.season, data:Array.isArray(file.data) ? file.data : Object.values(file.data)};
}
export async function tftEquipmentNames() {
  const {data} = await tftData('equip');
  const image = url => typeof url === 'string' ? url.split('/').pop().replace(/\.\w+$/,'').toLowerCase() : undefined;
  return Object.fromEntries(data.flatMap(e => [[String(e.equipId), e.name], [String(e.TFTID), e.name], [image(e.imagePath), e.name]])
    .filter(([k]) => k && k !== 'undefined'));
}

export async function lookup({ kind, keyword = '', limit = 10, offset = 0 }) {
  const v = await version();
  const file = await catalog(v, kind);
  const rows = Object.values(file.data);
  const records = [];
  const names = (ids, dict) => (ids || '').split(/[|,]/).map(id => dict[id]?.name).filter(Boolean);
  if (kind === 'hero') {
    const [jobs, races] = await Promise.all(['job', 'race'].map(k => catalog(v, k)));
    // The same hero appears once per star level. Preserve alternate forms and costs.
    const seen = new Set();
    for (const h of rows.sort((a,b) => Number(a.mapID)-Number(b.mapID))) {
      const key = [h.name,h.price,h.species,h.class,h.heroPaint].join(':');
      if (h.showHeroTag !== '1' || seen.has(key)) continue;
      seen.add(key);
      records.push({ id:h.id, name:h.name, cost:h.price, traits:[...names(h.species,races.data), ...names(h.class,jobs.data)],
        hp:h.initHP, attack:h.initAttackDamage, attackSpeed:h.attackSpeed, armor:h.armor, magicResist:h.magicResist,
        mana:[h.initMP,h.maxMP], range:h.attackRange, skill:h.skillName, effect:h.skillDesc, scaling:h.skillValueDesc });
    }
  } else {
    for (const h of rows) {
      const entry = {id:h.id, name:h.name, type:h.type, level:h.level, stats:h.basicDesc, effect:h.desc || h.prefix, breakpoints:h.desc2};
      if (kind === 'equipment') entry.components = names([h.synthesis1,h.synthesis2].join(','), file.data);
      records.push(entry);
    }
  }
  const found = records.filter(x => x.id === keyword || [x.name,x.type,x.skill,...(x.traits || [])].some(y => y?.includes(keyword)));
  found.sort((a,b) => Number(b.name === keyword) - Number(a.name === keyword));
  return { ...source(v), url:root + v[types[kind]+'url'], updated:file.time, total:found.length, results:found.slice(offset,offset+limit) };
}

export async function guides({keyword='', limit=5, detail=false, offset=0}) {
  const v = await version();
  if (!/^https:\/\/game\.gtimg\.cn\/images\/lol\/act\/jkzlkauto\/json\/lineupJson\/[\w/]+\/lineup_detail_total\.json$/.test(v.lineup)) {
    throw Error('当前赛季未找到官网阵容库');
  }
  const [list, heroes, items, augments] = await Promise.all([read(v.lineup), ...['hero','equipment','augment'].map(k => catalog(v,k))]);
  const resolve = (s, db) => (s || '').split(',').filter(Boolean).map(id => db.data[id]?.name || id);
  const results = [];
  for (const row of list.lineup_list) {
    if (String(row.mode) !== v.mode) continue;
    const d = typeof row.detail === 'string' ? JSON.parse(row.detail) : row.detail;
    const board = (d.hero_location || []).map(h => ({name: heroes.data[h.hero_id]?.name || h.hero_id, position:h.location,
      carry:h.is_carry_hero, equipment:resolve(h.equipment_id,items)}));
    if (![d.line_name,...board.map(h=>h.name)].some(x=>x?.includes(keyword)) && keyword !== row.id) continue;
    const entry = {id:row.id, name:d.line_name, published:row.rel_time, author:row.lineupauthor_data?.name, units:board.map(x=>x.name)};
    if (detail) Object.assign(entry, { board, early:d.early_info, roll:d.d_time, positioning:d.location_info, counters:d.enemy_info,
      augments:resolve(d.hexbuff?.recomm,augments), augmentAdvice:d.hex_info, equipment:d.equipment_info, code:d.shareCode });
    results.push(entry);
  }
  results.sort((a,b)=>b.published.localeCompare(a.published));
  return {...source(v), url:v.lineup, total:results.length, results:results.slice(offset,offset+(detail ? Math.min(3,limit) : limit))};
}

// Decode Next.js page data as JSON only. Reject missing fields instead of guessing.
function flight(html) {
  return [...html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)].map(m => JSON.parse(m[1])).join('');
}
export function parseMeta(html, home='') {
  const text = flight(html);
  const rows = text.match(/"initialRows":(\[.*?\]),"initialSetId":(\d+),"initialGameVersion":"([^"]+)"/s);
  if (!rows) throw Error('DataJ 页面格式已更改，未找到阵容统计');
  const gameVersions = JSON.parse(text.match(/"gameVersions":(\[.*?\])/s)?.[1] || '[]');
  const version = gameVersions.find(x => String(x.setId)===rows[2] && x.gameVersion===rows[3]);
  const header = flight(home);
  const same = header.includes('"initialSetId":'+rows[2]+',"initialGameVersion":"'+rows[3]+'"');
  const updated = same ? header.match(/"dataUpdatedAt":"([^"]+)"/)?.[1] : undefined;
  const items = JSON.parse(rows[1]);
  if (!items.length || items.some(x=>x.dataMode!=='stats' || ![x.avgPlacement,x.top4Rate,x.topRate,x.pickRate,x.sampleCount].every(Number.isFinite))) {
    throw Error('DataJ 未返回可核验的胜率数据');
  }
  return {url:compURL, set:rows[2], patch:rows[3], updated:updated || '更新时间未确认', battles:version?.battleCount,
    scope:same && home.includes('高分段') ? '高分段' : '未确认', items};
}
export async function meta({keyword='', sort='top4Rate', minimum=0, limit=10}) {
  const {items,...info} = parseMeta(...await Promise.all([read(compURL,false), read('https://www.dataj.cc/',false).catch(()=> '')]));
  const matches = items.filter(x=>x.sampleCount>=minimum && [x.name,...x.heroes.map(h=>h.heroName),...x.traits.map(t=>t.name)].some(y=>y.includes(keyword)));
  matches.sort((a,b)=>sort==='avgPlacement' ? a[sort]-b[sort] : b[sort]-a[sort]);
  return {...info, total:matches.length, units:'top4Rate 和 topRate 为百分数，pickRate 为每局出场数', results: matches.slice(0,limit).map(x=>({
    name:x.name, tier:x.tier, sampleCount:x.sampleCount, avgPlacement:x.avgPlacement, top4Rate:x.top4Rate, topRate:x.topRate,
    pickRate:x.pickRate, units:x.heroes.map(h=>h.heroName), carries:x.heroes.filter(h=>h.isCarry).map(h=>h.heroName), traits:x.traits.map(t=>t.name)
  }))};
}
export async function notices({keyword='', limit=8, id, offset=0}) {
  const items = (await read(newsURL)).data.items;
  const rows = items.map(n=>({id:n.iDocID,title:n.sTitle,published:n.sIdxTime,url:'https://jcc.qq.com/#/news/'+n.iDocID}));
  if (!id) return {url:newsURL, results:rows.filter(n=>n.title.includes(keyword)).slice(0,limit)};
  const match = rows.find(n=>n.id===id);
  if (!match) throw Error('请选择公告列表中的完整字符串 ID');
  const t = Math.floor(Date.now()/1000);
  const sign = createHash('md5').update('JK_gwJK_gw283'+t).digest('hex');
  const query = new URLSearchParams({ibiz:283,source:'JK_gw',subBiz:0,t,sign,id,detailFlag:1});
  const item = (await read('https://apps.game.qq.com/cmc/complexDetail?'+query,true,'notice:'+id)).data?.[0];
  if (!item?.sContent || item.iDocID!==id) throw Error('公告正文暂不可读，请查看官网原文');
  const body = item.sContent.replace(/<img\b[^>]*>/gi,'[图片见原文]').replace(/<\/?(?:p|br|li|div)\b[^>]*>/gi,'\n').replace(/<[^>]+>/g,'').replaceAll('&nbsp;',' ').replace(/\n+/g,'\n').trim();
  return {...match, text:body.slice(offset,offset+6000), length:body.length, nextOffset:offset+6000<body.length ? offset+6000 : null};
}
export async function status() {
  const v = await version();
  const [stats, news] = await Promise.allSettled([meta({limit:0}),notices({limit:4})]);
  return {...source(v), config:configURL, lineup:v.lineup, latest:news.value?.results || '公告暂不可用',
    dataJ:stats.value || 'DataJ 暂不可用', note:'腾讯资源版本号与公告补丁号口径不同。核对公告日期和 DataJ 更新时间后再比较。'};
}
