import fs from 'node:fs/promises';
import {loadBattle,fights,curves} from './battle.mjs';
import {defaultCookie,GAMES} from './player.mjs';
import {tftData} from './public.mjs';

// 把某一局某回合的对战导出成 TFT Fight Lab 的分享链接。链接里只有双方棋子、站位、星级、装备和强化符文，
// 没有昵称和账号标识。格式照 Fight Lab 的 src/lib/share.ts：#f=<base64url 的 varint 流>，版本 1。
const mapFile = new URL('./fightlab-map.json', import.meta.url);
let schemaCache;

async function fightLabSchema(base, transport) {
  if (schemaCache?.until > Date.now() && schemaCache.base === base) return schemaCache.value;
  const res = await transport(base + 'data/set19_schema.json', {signal:AbortSignal.timeout(20000)});
  if (!res.ok) throw Error(`Fight Lab 数据读取失败：HTTP ${res.status}`);
  const value = await res.json();
  schemaCache = {base, value, until:Date.now() + 3600_000};
  return value;
}

class Writer {
  bytes = [];
  varint(value) {
    let v = Math.max(0, Math.floor(value));
    while (v >= 0x80) { this.bytes.push((v & 0x7f) | 0x80); v = Math.floor(v / 128); }
    this.bytes.push(v);
  }
  text(value) {
    const encoded = new TextEncoder().encode(value);
    this.varint(encoded.length);
    this.bytes.push(...encoded);
  }
}
function writeBoard(w, board) {
  w.varint(board.level ?? 0);
  w.varint(board.units.length);
  for (const u of board.units) {
    w.varint(u.champion_id);
    w.varint(u.slot * 4 + (u.star - 1));
    w.varint(u.items.length);
    u.items.forEach(id => w.varint(id));
  }
  w.varint(board.augments.length);
  board.augments.forEach(id => w.varint(id));
  w.varint(board.summons.length);
  for (const s of board.summons) { w.varint(s.trait_id); w.varint(s.slot); w.text(s.name); }
  w.text('');
}
export function encodeFight(stage, boardA, boardB) {
  const w = new Writer();
  w.varint(1);
  w.varint(stage);
  writeBoard(w, boardA);
  writeBoard(w, boardB);
  return Buffer.from(w.bytes).toString('base64url');
}

const file = p => String(p ?? '').split('/').pop().replace(/\.\w+$/, '');
// 掌盟坐标：y=3 是前排、y=0 是后排，x 为 0..6；Fight Lab 的格子是 行*7+列，第 0 行是前排。
export const slotOf = (x, y) => (3 - y) * 7 + x;
// 云顶之弈的棋子没有 x、y，只有格子编号：1..7 是前排。对手一侧存的是对手棋盘旋转 180° 后的样子，转回对手自己的视角。
export const tftSlot = (key, foe) => {
  const s = Number(key) - 1;
  if (!(s >= 0 && s < 28)) return -1;
  return foe ? (3 - Math.floor(s / 7)) * 7 + (6 - s % 7) : s;
};
const label = slot => 'ABCD'[Math.floor(slot / 7)] + (slot % 7 + 1);
// 掌盟只给出选中的强化符文和顺序，没有选择回合，按常规的 2-1、3-2、4-2 推算该回合已经选了几个。
const roundValue = r => { const [a, b] = String(r).split('-').map(Number); return a * 10 + (b || 0); };
export const augmentsBy = round => ['2-1','3-2','4-2'].filter(r => roundValue(r) <= roundValue(round)).length;

export async function fightLink({round, ...args}, auth=defaultCookie, transport=fetch) {
  const map = JSON.parse(await fs.readFile(mapFile, 'utf8'));
  const {d, G, members, target} = await loadBattle(args, auth, transport);
  const tft = G === GAMES.tft;
  const fought = fights(target);
  const filled = f => Object.keys(f.mine.piece_map || {}).length && Object.keys(f.foe?.piece_map || {}).length;
  const rounds = [...fought].filter(([,f]) => filled(f)).map(([r]) => r);
  if (!rounds.length) throw Error('这一局没有双方阵容都完整的玩家对战回合。');
  round ??= rounds.at(-1);
  const f = fought.get(round);
  if (!f || !filled(f)) throw Error(`这一局的 ${round} ${f ? '有一方阵容是空的' : '没有玩家对战'}。可导出的回合：${rounds.join('、')}`);
  const fl = await fightLabSchema(map.fightLab.url, transport);
  const ids = list => new Map(list.map(x => [x.api_name, x]));
  const champs = ids(fl.champions), items = ids(fl.items), augs = ids(fl.augments), traits = ids(fl.traits);
  const skipped = new Set(), names = new Map();
  const zh = {...map.zh};
  // 云顶之弈的头像、装备图标文件名就是 Riot 的英文 ID（小写），直接对 Fight Lab；中文名取当前赛季的云顶资料。
  const lower = list => new Map(list.map(x => [x.api_name.toLowerCase(), x.api_name]));
  const champApi = lower(fl.champions), itemApi = lower(fl.items), tftItem = new Map();
  if (tft) {
    const [chess, equip] = await Promise.all([tftData('chess'), tftData('equip')].map(p => p.catch(() => ({data:[]}))));
    for (const c of chess.data) if (c.hero_EN_name) zh[c.hero_EN_name] = c.displayName;
    for (const e of equip.data) if (e.englishName) { zh[e.englishName] = e.name; tftItem.set(String(e.equipId), e.englishName); }
  }
  const en = (api, ref) => { if (zh[api]) names.set(zh[api], ref.name); return ref.id; };
  // 纹章按它给的羁绊对，Fight Lab 有的纹章 ID 还是占位名。
  const emblemOf = api => {
    const trait = traits.get(String(api).replace(/_Emblem$/i, ''));
    return trait && fl.items.find(i => i.kind === 'emblem' && i.grants_trait === trait.id)?.api_name;
  };
  const tftItemApi = e => {
    const api = itemApi.get(file(e.picture).toLowerCase()) ?? tftItem.get(String(e.equip_id));
    if (items.has(api)) return api;
    const named = tftItem.get(String(e.equip_id)) ?? file(e.picture);
    return /_emblem$/i.test(named) ? emblemOf(fl.traits.find(t => t.api_name.toLowerCase() === named.toLowerCase().replace(/_emblem$/, ''))?.api_name) ?? api : api;
  };
  const itemApiOf = e => tft ? tftItemApi(e) : map.items[e.equip_id];

  function board(side, member, foe) {
    const units = [], summons = [], shown = [];
    for (const [key, p] of Object.entries(side.piece_map || {})) {
      const slug = tft ? file(p.picture).toLowerCase().replace(/^da_/, '').replace(/\d+$/, '') : file(p.picture).replace(/^s\d+_head_/, '');
      const slot = tft ? tftSlot(key, foe) : slotOf(Number(p.x), Number(p.y));
      if (!(slot >= 0 && slot < 28)) { skipped.add(`坐标异常的棋子 ${slug}`); continue; }
      const summon = map.summons[slug];
      if (summon && traits.has(summon.trait)) {
        summons.push({trait_id:traits.get(summon.trait).id, slot, name:summon.name});
        shown.push(`${label(slot)} ${zh[summon.trait] ?? ''}召唤物`);
        continue;
      }
      const api = tft ? champApi.get(file(p.picture).toLowerCase()) : map.champions[slug], champ = champs.get(api);
      if (!champ) { skipped.add(`模拟器没有的棋子 ${slug}`); continue; }
      const kept = [];
      for (const e of p.equip_list || []) {
        const item = items.get(itemApiOf(e));
        if (item) kept.push(en(item.api_name, item)); else skipped.add(`对不上的装备 ${e.equip_id}`);
      }
      units.push({champion_id:en(api, champ), slot, star:Math.min(3, Math.max(1, Number(p.star_num) || 1)), items:kept.slice(0,3)});
      const zhItems = (p.equip_list || []).map(e => zh[itemApiOf(e)]).filter(Boolean);
      shown.push(`${label(slot)} ${zh[api] ?? champ.name}${p.star_num || 1}★` + (zhItems.length ? `[${zhItems.join(',')}]` : ''));
    }
    const augments = [];
    for (const h of (member?.hex_buff_list || []).slice(0, augmentsBy(round))) {
      const aug = augs.get(map.augments[`${String(h.name).trim()}|${file(h.picture)}`]);
      if (aug) augments.push(en(aug.api_name, aug)); else skipped.add(`对不上的强化符文 ${h.name}`);
    }
    // 云顶之弈没有每回合人口，按场上棋子数估算等级。
    const k = member ? curves(member) : null, i = k ? k.x.indexOf(round) : -1;
    const last = tft && k && i === k.x.length - 1 ? Number(member.statistical_data?.level) : 0;
    const level = tft ? last || Math.min(10, units.length + summons.length) || undefined : i >= 0 && k.pop[i] ? Math.round(k.pop[i]) : undefined;
    shown.sort();
    return {payload:{level, units, augments, summons}, shown, level};
  }
  const foeMember = members.find(m => m.nickname === f.foe?.nick_name);
  const me = board(f.mine, target, false), them = board(f.foe || {}, foeMember, true);
  if (!me.payload.units.length || !them.payload.units.length) throw Error(skipped.size
    ? `${round} 有一方的棋子模拟器都对不上（这局是「${d.set_name || '未知'}」赛季，Fight Lab 只有当前的 Set 19「棱彩音乐盛典」）。`
    : `${round} 有一方阵容是空的，无法导出。`);
  const stage = Number.parseInt(round, 10) || 1;
  const link = map.fightLab.url + '#f=' + encodeFight(stage, me.payload, them.payload);
  const sameData = fl.metadata?.source === map.fightLab.source;
  return {
    source:`掌盟${G.label}单局详情 → TFT Fight Lab 模拟器链接`, round, battleId:String(d[G.idKey]),
    realResult:f.mine.is_win ? '胜' : '负', opponent:f.foe?.nick_name, link,
    me:{side:'下方 A 队', level:me.level, board:me.shown}, opponent_board:{side:'上方 B 队', level:them.level, board:them.shown},
    names:Object.fromEntries(names), ...(skipped.size ? {skipped:[...skipped]} : {}),
    note:'打开链接即可重放这场对位，可拖动棋子、换装备再模拟。格子 A 是前排、D 是后排，数字是从左往右的列。'+
      (tft ? '掌盟的云顶之弈详情没有强化符文和每回合人口，链接里不带强化符文，等级按场上棋子数估算。'
        : '强化符文按 2-1、3-2、4-2 的常规节奏推算这回合已经选了几个。')+
      '模拟器是英文界面，names 是中英对照。模拟器只建模战斗，结果是参考，不等于实战。'+
      (sameData || tft ? '' : '注意：Fight Lab 的数据已更新，与对照表生成时不同，可能有对不上的地方，可重跑 scripts/fightlab-map.mjs。')
  };
}
