// 生成金铲铲到 TFT Fight Lab 的对照表：node scripts/fightlab-map.mjs [CDragon zh_cn.json 路径 en_us.json 路径]
// 换赛季或 Fight Lab 更新数据后重跑。只读公开数据，不需要登录。
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {catalogData} from '../public.mjs';

const FIGHT_LAB = 'https://vitalogism.github.io/tft-fight-lab/';
const CDRAGON = 'https://raw.communitydragon.org/pbe/cdragon/tft/';
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fightlab-map.json');

const json = async url => { const r = await fetch(url); if (!r.ok) throw Error(`${url} HTTP ${r.status}`); return r.json(); };
const fl = await json(FIGHT_LAB + 'data/set19_schema.json');
const local = async (arg, lang) => arg ? JSON.parse(await fs.readFile(arg, 'utf8')) : json(CDRAGON + lang + '.json');
const [cdZh, cdEn] = await Promise.all([local(process.argv[2], 'zh_cn'), local(process.argv[3], 'en_us')]);
// Riot 的中文名：先按内部名，内部名不同时按英文名找到同一条目。
const zhByApi = new Map(cdZh.items.map(i => [i.apiName, i.name]));
const zhByEn = new Map(cdEn.items.filter(i => i.name && zhByApi.has(i.apiName)).map(i => [i.name.toLowerCase(), zhByApi.get(i.apiName)]));
const cdName = {get: (api, en) => zhByApi.get(api) ?? (en ? zhByEn.get(en.toLowerCase()) : undefined)};
const [heroes, equip, hexes, jobs, races] = await Promise.all(['hero','equipment','augment','job','race'].map(catalogData));

const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9一-鿿]/g, '');
const file = p => String(p ?? '').split('/').pop().replace(/\.\w+$/, '');
const report = {};
const miss = (kind, what) => (report[kind] ??= []).push(what);

// 棋子：金铲铲头像文件名 s19_head_<slug> 与 Fight Lab 的 DA_<Slug>19 对上。
const championAlias = {renata:'DA_RenataGlasc19', seraphine:'DA_Seraphine19_Indie', ahri:'DA_19_Ahri', akali_td:'DA_Akali_TrueDamage19',
  nidaleecougar:'DA_Nidalee19'};
const unsupported = new Set(['infernalidol','drum','accordian','banjo','trumpet','jhinviolin','riftherald','chogath']);
const flChampion = new Map(fl.champions.map(c => [norm(c.api_name.replace(/^DA_/, '').replace(/19$/, '')), c.api_name]));
const champions = {}, zh = {};
for (const h of heroes.data) {
  const slug = file(h.picture).replace(/^s\d+_head_/, '');
  if (!/^s19_head_/.test(file(h.picture))) continue;
  const api = championAlias[slug] ?? (/^seraphine/.test(slug) ? championAlias.seraphine : /^sona_/.test(slug) ? 'DA_Sona19' : flChampion.get(norm(slug)));
  if (api) { champions[slug] = api; zh[api] ??= h.name; }
  else if (!unsupported.has(slug)) miss('champions', `${h.name}(${slug})`);
}
// 羁绊召唤物：地狱偶像来自摇滚恶魔。乐器、峡谷先锋等 Fight Lab 没有建模。
const summons = {infernalidol:{trait:'DA_DemonVision19', name:'Infernal Idol'}};

// 羁绊：图标 s19_trait_icon_<slug>；对不上时按成员棋子重合度匹配。
const traitSlug = t => norm(t.api_name.replace(/^DA_/, '').replace(/19.*$/, '').replace(/_UniqueTrait$/, ''));
const jccTraits = [...jobs.data, ...races.data].filter(t => t.setid === '19' || /s19_trait/.test(t.picture));
const traitOf = new Map();
for (const t of jccTraits) {
  const slug = norm(file(t.picture).replace(/^s\d+_trait_icon_/, ''));
  let hit = fl.traits.find(x => traitSlug(x) === slug);
  if (!hit) {
    const members = new Set(heroes.data.filter(h => `${h.class}|${h.species}`.split(/[|,]/).includes(t.id))
      .map(h => champions[file(h.picture).replace(/^s\d+_head_/, '')]).filter(Boolean));
    let best = 0;
    for (const x of fl.traits) {
      const theirs = new Set(fl.champions.filter(c => c.traits.includes(x.id)).map(c => c.api_name));
      const both = [...members].filter(a => theirs.has(a)).length;
      const score = both / (members.size + theirs.size - both || 1);
      if (score > best && score >= 0.6) { best = score; hit = x; }
    }
  }
  if (hit) { traitOf.set(t.id, hit); zh[hit.api_name] ??= t.name; } else miss('traits', `${t.name}(${slug})`);
}

// 装备：基础装备按固定对照，成装按两件基础装备的配方，光明装备按原装备，纹章按羁绊，其余按中文名或图标名。
const flItems = fl.items, byApi = new Map(flItems.map(i => [i.api_name, i]));
const component = {1001:'B.F. Sword',1002:'Recurve Bow',1003:'Needlessly Large Rod',1004:'Tear Of The Goddess',1005:'Chain Vest',
  1006:'Negatron Cloak',1007:"Giant's Belt",1008:'Spatula',1009:'Sparring Gloves',1010:'Frying Pan'};
const items = {};
const flByName = new Map(flItems.map(i => [i.name, i]));
for (const [id, name] of Object.entries(component)) items[id] = flByName.get(name)?.api_name;
const recipeKey = r => [...r].sort((a,b) => a-b).join('+');
const flByRecipe = new Map(flItems.filter(i => i.kind === 'completed' && i.recipe).map(i => [recipeKey(i.recipe), i.api_name]));
const flId = api => byApi.get(api)?.id;
const jccById = new Map(equip.data.map(e => [e.id, e]));
const flByZh = new Map(flItems.filter(i => cdName.get(i.api_name, i.name)).map(i => [norm(cdName.get(i.api_name, i.name)), i.api_name]));
const flBySlug = new Map(flItems.map(i => [norm(i.api_name.replace(/^DA_/, '').replace(/^Artifact_/, '').replace(/19/g, '')), i.api_name]));
const itemAlias = {'秘法手套':'DA_ThiefsGloves', '暴风之剑':'DA_Component_BFSword', '基克的先驱':'DA_ZekesHerald', '兰顿之兆':'DA_RanduinsOmen',
  '能量圣杯':'DA_ChaliceOfPower', '兹若特传送门':'DA_ZZRotPortal', '死亡之蔑':'DA_Artifact_DeathsDefiance', '纳沃利烁刃':'DA_Artifact_NavoriFlickerblade'};
for (const e of equip.data) {
  if (items[e.id]) continue;
  let api = itemAlias[e.name];
  if (!api && e.type === '成型装备') {
    const a = flId(items[e.synthesis1]), b = flId(items[e.synthesis2]);
    if (a !== undefined && b !== undefined) api = flByRecipe.get(recipeKey([a, b]));
  }
  if (!api && e.type === '转职纹章') {
    const trait = traitOf.get(e.fetterID);
    api = trait && flItems.find(i => i.kind === 'emblem' && i.grants_trait === trait.id)?.api_name;
  }
  if (!api && e.type === '光明武器') {
    const base = equip.data.find(x => x.type === '成型装备' && x.name === e.name.replace(/^光明版/, ''));
    const baseApi = base && (items[base.id] ?? itemAlias[base.name]);
    api = baseApi && flItems.find(i => i.kind === 'radiant' && i.name === 'Radiant ' + byApi.get(baseApi)?.name)?.api_name;
  }
  api ??= flByZh.get(norm(e.name)) ?? flBySlug.get(norm(file(e.picture).replace(/^s19_/, '')));
  if (api) { items[e.id] = api; zh[api] ??= e.name; }
  else if (['成型装备','光明武器','转职纹章','神器装备','辅助装备'].includes(e.type)) miss('items', `${e.name}(${e.type})`);
}
for (const [id, api] of Object.entries(component)) { const e = jccById.get(id); const a = items[id]; if (e && a) zh[a] ??= e.name; }

// 强化符文：金铲铲对普通版和「+」版用同一个图标，所以按「名称|图标」做键，同名时再看等级和「+」的个数。
// 社区数据还没有中文名的新符文，用下面人工核对过的译名对照。
const augmentAlias = {'千刀万剐':'DA_Swiftstriker19_DeathByAThousandCuts', '风暴聚集':'DA_Pentakill19_GatheringStorm',
  '彻夜摇滚':'DA_DemonVision19_RockAllNite', '夜空正被点亮':'DA_IonicSpark19_LightUpTheSky', '化痛苦为激情':'DA_TrueDamage19_PainIntoPassion',
  '在剧院中永生':'DA_Classical19_CombatAugment', '狂斧渐强音':'DA_Olaf19_HeroAugment', '爆梗重拳':'DA_Sett19_HeroAugment',
  '他是电 他是光':'DA_Kennen19_HeroAugment', '齿痕':'DA_Elise19_HeroAugment', '我又蹦又唱':'DA_Lillia19_HeroAugment',
  '救生员值班中':'DA_Renekton19_HeroAugment', '举高点，提伯斯！我看不到舞台':'DA_Annie19_HeroAugment',
  '四分之三拍':'DA_ThreeFourTime', '四分之四拍':'DA_FourFourTime', '重聚演出':'DA_ReunionShowI', '重聚演出 II':'DA_ReunionShowII',
  '刷新.exe':'DA_Glitterbomb19_RerollExe', '盲盒':'DA_VIPAccess', '盲盒 II':'DA_VIPAccessII', '一枝独秀':'DA_Augment19_Heartsteel_BigSolo',
  '小分队':'DA_Augment19_Heartsteel_SmallSquad', '股东大会':'DA_Augment19_Manager_StakeholderMeeting',
  '股东大会+':'DA_Augment19_Manager_StakeholderMeetingLate', '浓缩咖啡':'DA_ThatsThatEspresso', '一，二，三':'DA_OneTwosThree',
  '奇异二重奏':'DA_DangerousDuet', '奇异二重奏 II':'DA_DangerousDuetII', '奇异二重奏 III':'DA_DangerousDuetIII',
  '跟上节奏':'DA_Steamroll', '舞蹈派对':'DA_Choreographer19_DanceParty', '秘法帮派':'DA_BandOfThieves', '秘法帮派 II':'DA_BandOfThievesII',
  '秘法帮派 II+':'DA_BandOfThievesIIPlus', '秘法帮派 II++':'DA_BandOfThievesIIPlusPlus', '我欲成仙':'DA_Heavenscale19_TheImmortalJourney',
  '海之歌之冕':'DA_19_OceanSongCrown', '海之歌之环':'DA_19_OceanSongCirclet', '摇滚恶魔之冕':'DA_19_DemonVisionCrown',
  '摇滚恶魔之环':'DA_19_DemonVisionCirclet', '古典乐之冕':'DA_19_VirtuososCrown', '古典乐之环':'DA_19_VirtuososCirclet',
  '舞者之环':'DA_19_ChoreographerCirclet'};
const plusCount = t => String(t ?? '').trim().match(/\+*$/)[0].length;
const augSlug = v => norm(String(v).replace(/^DA_/, '').replace(/Plus/g, '').replace(/19/g, '')).replace(/(iii|ii|i|\d)$/, '');
const flAug = fl.augments.map(a => ({a, zh:norm(cdName.get(a.api_name, a.name) ?? ''), slug:augSlug(a.api_name), plus:plusCount(a.name)}));
const flAugApi = new Set(fl.augments.map(a => a.api_name));
const augments = {};
for (const h of hexes.data) {
  const tier = Number(h.level), plus = plusCount(h.name);
  const pick = list => list.find(x => x.a.tier === tier && x.plus === plus) ?? list.find(x => x.plus === plus) ?? list.find(x => x.a.tier === tier) ?? list[0];
  const alias = augmentAlias[h.name.trim()];
  const api = (flAugApi.has(alias) ? alias : undefined) ?? pick(flAug.filter(x => x.zh && x.zh === norm(h.name)))?.a.api_name
    ?? pick(flAug.filter(x => x.slug === augSlug(file(h.icon))))?.a.api_name;
  if (api) { augments[`${h.name.trim()}|${file(h.icon)}`] = api; zh[api] ??= h.name.trim(); }
  else miss('augments', h.name);
}

const map = {generatedAt:new Date().toISOString(), fightLab:{url:FIGHT_LAB, patch:fl.metadata?.patch, source:fl.metadata?.source},
  jcc:{season:heroes.season, version:heroes.version}, champions, summons, items, augments, zh};
await fs.writeFile(out, JSON.stringify(map, null, 1) + '\n');
const count = o => Object.values(o).filter(Boolean).length;
console.log(`已写入 ${out}`);
console.log(`棋子 ${count(champions)}，装备 ${count(items)}/${flItems.length}，强化符文 ${count(augments)}，羁绊 ${traitOf.size}/${fl.traits.length}`);
for (const [kind, list] of Object.entries(report)) console.log(`未匹配${kind} ${list.length}：${[...new Set(list)].join('、')}`);
