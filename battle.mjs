import {tftData} from './public.mjs';
import {locate,battlePages,beijing,defaultCookie,itemName,GAMES} from './player.mjs';

// 单局复盘：把掌盟单局详情压成模型能直接分析的文字，不返回头像、图片地址和用户标识。
const common = 'board 是该回合对战时场上的棋子和装备，不含备战席；itemTimeline 是装备第一次出现在场上的回合，不等于合成时间。'+
  '没有商店、刷新次数、备战席和选秀数据。';
const notes = {
  jcc:'时间为北京时间。rounds 的 hp、gold、pop 来自掌盟走势图（pop 为人口）；'+common+'强化符文按选择顺序排列，没有选择回合。',
  tft:'时间为北京时间。掌盟的云顶之弈详情没有走势图、人口和强化符文，rounds 的 hp、gold 取自每场玩家对战后的记录（只有对战回合）；'+common,
};
const imageKey = url => typeof url === 'string' ? url.split('/').pop().replace(/\.\w+$/,'').toLowerCase() : '';

// 取一局的详情，找出要看的那位玩家。复盘和导出模拟器共用。
export async function loadBattle({appId,nickname,area,userId,via,kind='jcc',game=1,battleId}, auth, transport) {
  const who = await locate({appId,nickname,area,userId,via,kind}, auth, transport);
  const G = who.G;
  let listed;
  if (!battleId) {
    const battles = await battlePages(who.request, who.scene, game, G);
    listed = battles[game-1];
    if (!listed) throw Error(battles.length ? `掌盟只返回了最近 ${battles.length} 局，没有第 ${game} 局。`
      : `已找到 ${who.info.area_name || ''}「${who.info.nickname || ''}」，但掌盟没有返回近期${G.label}对局。`);
    battleId = listed[G.idKey];
  }
  const d = await who.request(G.detail,{scene:who.scene, [G.idKey]:String(battleId)});
  const members = Array.isArray(d[G.membersKey]) ? d[G.membersKey] : [];
  const self = d[G.userKey];
  const target = members.find(m => m.nickname === self?.nickname && m.ranking === self?.ranking)
    ?? members.find(m => m.nickname === who.info.nickname);
  if (!target) throw Error('掌盟没有返回这一局的玩家详情。');
  return {who, G, listed, battleId, d, members, target};
}

// 某位玩家每场对战的双方阵容：自己总在 bottom，对手在 top，两边坐标都是各自视角。
export function fights(m) {
  const out = new Map();
  for (const r of m.reviews || []) {
    const sides = [r.discs_top_info, r.discs_bottom_info].filter(Boolean);
    const mine = sides.find(s => s.nick_name === m.nickname);
    if (mine) out.set(r.number, {mine, foe:sides.find(s => s !== mine)});
  }
  return out;
}
export function curves(m) {
  // 云顶之弈没有走势图，用每场对战后自己一侧的血量、金币。
  if (!m.charts) {
    const f = [...fights(m)];
    return {x:f.map(([r]) => r), hp:f.map(([,x]) => Number(x.mine.blood)), gold:f.map(([,x]) => Number(x.mine.money)), pop:[]};
  }
  const c = m.charts;
  const series = Object.fromEntries([...(c.values_left || []), ...(c.values_right || [])].map(v => [v.title, v.dataArray || []]));
  return {x:c.x_label_values || [], hp:series['血量'] || [], gold:series['金钱'] || [], pop:(series['人口'] || []).map(v => v/10)};
}

export async function battle(args, auth=defaultCookie, transport=fetch, itemNames) {
  const {who, G, listed, battleId, d, members, target} = await loadBattle(args, auth, transport);
  const tft = G === GAMES.tft;
  const items = await (itemNames ?? G.items)().catch(() => ({}));

  // 回合对战里的棋子和装备没有中文名，用同一局里带名字的棋子、装备按头像对上；云顶之弈再查当前赛季英雄资料。
  const heroes = new Map();
  const learn = p => { if (p?.picture && p.hero_name) heroes.set(imageKey(p.picture), p.hero_name); };
  for (const m of members) {
    m.piece_list?.forEach(p => {
      learn(p);
      for (const e of p.equips || []) if (e.equip_name) { items[e.equip_id] = e.equip_name; items[imageKey(e.equip_img)] = e.equip_name; }
    });
    for (const r of m.reviews || []) for (const side of [r.discs_top_info, r.discs_bottom_info])
      for (const tab of [side?.menu?.tab_left, side?.menu?.tab_right]) tab?.list?.forEach(learn);
  }
  if (tft) for (const c of (await tftData('chess').catch(() => ({data:[]}))).data)
    if (!heroes.has(imageKey(c.name))) heroes.set(imageKey(c.name), c.displayName);
  const heroOf = p => p.hero_name || heroes.get(imageKey(p.picture)) || p.picture?.match(/head_(\w+)\./)?.[1] || `棋子${p.piece_id}`;
  const itemOf = e => itemName(e, items);
  const unit = p => `${heroOf(p)}${p.star_num || 1}★` + (p.equip_list?.length ? `[${p.equip_list.map(itemOf).join(',')}]` : '');
  const board = list => (list || []).map(unit).join(' ');
  const stat = m => m.statistical_data || {};

  const c = curves(target), fought = fights(target);
  const results = new Map((target.stages || []).flatMap(s => s.round_list || []).map(r => [r.round, r]));
  const most = new Map(), itemTimeline = [];
  const rounds = c.x.map((round,i) => {
    const row = {round, hp:c.hp[i], gold:c.gold[i], pop:c.pop[i]};
    if (!c.pop.length) delete row.pop;
    const res = results.get(round);
    if (res) { row.result = res.is_win ? '胜' : '负'; if (res.hp_change) row.hpChange = res.hp_change; }
    const f = fought.get(round);
    if (!f) return row;
    const pieces = Object.values(f.mine.piece_map || {});
    row.result ??= f.mine.is_win ? '胜' : '负';
    if (!res && Number(f.mine.lost_blood)) row.hpChange = -Number(f.mine.lost_blood);
    row.opponent = f.foe?.nick_name;
    row.board = board(pieces);
    const count = new Map();
    for (const p of pieces) for (const e of p.equip_list || []) {
      const name = itemOf(e), n = (count.get(name) || 0) + 1;
      count.set(name, n);
      if (n > (most.get(name) || 0)) { most.set(name, n); itemTimeline.push({round, item:name, hero:heroOf(p)}); }
    }
    const damage = (f.mine.menu?.tab_left?.list || []).filter(x => Number(x.value) > 0)
      .sort((a,b) => b.value - a.value).slice(0,2).map(x => `${heroOf(x)} ${x.value}`);
    if (damage.length) row.topDamage = damage.join('，');
    return row;
  });

  const tierOf = m => {
    const r = m.game_rank_list?.[0];
    return m.full_rank_title ?? (r?.full_rank_title ? r.full_rank_title + (r.league_points ? ` ${r.league_points}胜点` : '') : undefined);
  };
  const summary = m => {
    const s = stat(m);
    return {rank:m.ranking, nickname:m.nickname, tier:tierOf(m), survivedTo:s.survival_round,
      // 云顶之弈的对玩家伤害、淘汰数掌盟一律给 0，不展示。
      winRounds:s.win_round, damageToPlayers:tft ? undefined : s.damage_to_players, remainingGold:s.remaining_gold_coins,
      boardValue:m.piece_list_price ?? s.chess_worth, level:tft ? s.level : undefined,
      augments:tft ? undefined : (m.hex_buff_list || []).map(h => h.name), traits:(m.buff_list || []).map(b => b.name),
      board:board(tft ? m.piece_list?.map(p => ({...p, equip_list:p.equips ?? p.equip_list})) : m.piece_list)};
  };
  const s = stat(target);
  // 金铲铲详情的 end_time 是结束时间；云顶之弈详情的 end_time 是开局时间，加上时长才是结束。
  const end = Number.isFinite(d.end_time) ? d.end_time + (tft ? Number(d.duration) || 0 : 0) : undefined;
  return {
    source:`掌盟${G.label}单局详情，非公开接口`, matchedBy:who.matchedBy,
    game:{title:G.label, battleId:String(d[G.idKey] ?? battleId), end:end ? beijing(end) : undefined,
      mode:d.game_match_type_name, season:d.set_name, minutes:d.duration ? Math.round(d.duration/60) : undefined, players:members.length},
    player:{...summary(target), region:who.info.area_name, lpDelta:listed?.specific_user_battle?.lp_delta || undefined,
      maxWinStreak:s.max_con_win, maxLoseStreak:s.max_con_lose,
      mvp:s.most_valuable_hero_name ? `${s.most_valuable_hero_name} ${s.most_valuable_hero_kill}/${s.most_valuable_hero_death}/${s.most_valuable_hero_assist}` : undefined,
      augments:tft ? undefined : (target.hex_buff_list || []).map(h => h.desc ? `${h.name}：${h.desc}` : h.name)},
    rounds, itemTimeline,
    others:members.filter(m => m !== target).sort((a,b) => a.ranking - b.ranking).map(m => {
      const k = curves(m);
      return {...summary(m), curve:{rounds:k.x.join(' '), hp:k.hp.join(' '), gold:k.gold.join(' '), ...(k.pop.length ? {pop:k.pop.join(' ')} : {})}};
    }),
    note:notes[who.kind]
  };
}
