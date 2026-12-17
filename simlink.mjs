import fs from 'node:fs/promises';
import {loadBattle,fights,curves} from './battle.mjs';
import {defaultCookie} from './player.mjs';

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
const label = slot => 'ABCD'[Math.floor(slot / 7)] + (slot % 7 + 1);
// 掌盟只给出选中的强化符文和顺序，没有选择回合，按常规的 2-1、3-2、4-2 推算该回合已经选了几个。
const roundValue = r => { const [a, b] = String(r).split('-').map(Number); return a * 10 + (b || 0); };
export const augmentsBy = round => ['2-1','3-2','4-2'].filter(r => roundValue(r) <= roundValue(round)).length;

export async function fightLink({round, ...args}, auth=defaultCookie, transport=fetch) {
  const map = JSON.parse(await fs.readFile(mapFile, 'utf8'));
  const {d, members, target} = await loadBattle(args, auth, transport);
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
  const en = (api, ref) => { if (map.zh[api]) names.set(map.zh[api], ref.name); return ref.id; };

  function board(side, member) {
    const units = [], summons = [], shown = [];
    for (const p of Object.values(side.piece_map || {})) {
      const slug = file(p.picture).replace(/^s\d+_head_/, '');
      const slot = slotOf(Number(p.x), Number(p.y));
      if (!(slot >= 0 && slot < 28)) { skipped.add(`坐标异常的棋子 ${slug}`); continue; }
      const summon = map.summons[slug];
      if (summon && traits.has(summon.trait)) {
        summons.push({trait_id:traits.get(summon.trait).id, slot, name:summon.name});
        shown.push(`${label(slot)} ${map.zh[summon.trait] ?? ''}召唤物`);
        continue;
      }
      const api = map.champions[slug], champ = champs.get(api);
      if (!champ) { skipped.add(`模拟器没有的棋子 ${slug}`); continue; }
      const kept = [];
      for (const e of p.equip_list || []) {
        const item = items.get(map.items[e.equip_id]);
        if (item) kept.push(en(item.api_name, item)); else skipped.add(`对不上的装备 ${e.equip_id}`);
      }
      units.push({champion_id:en(api, champ), slot, star:Math.min(3, Math.max(1, Number(p.star_num) || 1)), items:kept.slice(0,3)});
      const zhItems = (p.equip_list || []).map(e => map.zh[map.items[e.equip_id]]).filter(Boolean);
      shown.push(`${label(slot)} ${map.zh[api] ?? champ.name}${p.star_num || 1}★` + (zhItems.length ? `[${zhItems.join(',')}]` : ''));
    }
    const augments = [];
    for (const h of (member?.hex_buff_list || []).slice(0, augmentsBy(round))) {
      const aug = augs.get(map.augments[`${String(h.name).trim()}|${file(h.picture)}`]);
      if (aug) augments.push(en(aug.api_name, aug)); else skipped.add(`对不上的强化符文 ${h.name}`);
    }
    const k = member ? curves(member) : null, i = k ? k.x.indexOf(round) : -1;
    const level = i >= 0 && k.pop[i] ? Math.round(k.pop[i]) : undefined;
    return {payload:{level, units, augments, summons}, shown, level};
  }
  const foeMember = members.find(m => m.nickname === f.foe?.nick_name);
  const me = board(f.mine, target), them = board(f.foe || {}, foeMember);
  if (!me.payload.units.length || !them.payload.units.length) throw Error(`${round} 有一方阵容是空的，无法导出。`);
  const stage = Number.parseInt(round, 10) || 1;
  const link = map.fightLab.url + '#f=' + encodeFight(stage, me.payload, them.payload);
  const sameData = fl.metadata?.source === map.fightLab.source;
  return {
    source:'掌盟单局详情 → TFT Fight Lab 模拟器链接', round, battleId:String(d.battle_id),
    realResult:f.mine.is_win ? '胜' : '负', opponent:f.foe?.nick_name, link,
    me:{side:'下方 A 队', level:me.level, board:me.shown}, opponent_board:{side:'上方 B 队', level:them.level, board:them.shown},
    names:Object.fromEntries(names), ...(skipped.size ? {skipped:[...skipped]} : {}),
    note:'打开链接即可重放这场对位，可拖动棋子、换装备再模拟。格子 A 是前排、D 是后排，数字是从左往右的列。'+
      '强化符文按 2-1、3-2、4-2 的常规节奏推算这回合已经选了几个。'+
      '模拟器是英文界面，names 是中英对照。模拟器只建模战斗，结果是参考，不等于实战。'+
      (sameData ? '' : '注意：Fight Lab 的数据已更新，与对照表生成时不同，可能有对不上的地方，可重跑 scripts/fightlab-map.mjs。')
  };
}
