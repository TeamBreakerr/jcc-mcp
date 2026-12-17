import {equipmentNames} from './public.mjs';
import {locate,battlePages,beijing,defaultCookie} from './player.mjs';

// 单局复盘：把掌盟单局详情压成模型能直接分析的文字，不返回头像、图片地址和用户标识。
const note = '时间为北京时间。rounds 的 hp、gold、pop 来自掌盟走势图（pop 为人口）；board 是该回合对战时场上的棋子和装备，'+
  '不含备战席；itemTimeline 是装备第一次出现在场上的回合，不等于合成时间。强化符文按选择顺序排列，没有选择回合。'+
  '没有商店、刷新次数、备战席和选秀数据。';

// 取一局的详情，找出要看的那位玩家。复盘和导出模拟器共用。
export async function loadBattle({appId,nickname,area,game=1,battleId}, auth, transport) {
  const who = await locate({appId,nickname,area}, auth, transport);
  let listed;
  if (!battleId) {
    const battles = await battlePages(who.request, who.scene, game);
    listed = battles[game-1];
    if (!listed) throw Error(battles.length ? `掌盟只返回了最近 ${battles.length} 局，没有第 ${game} 局。`
      : `已找到 ${who.info.area_name || ''}「${who.info.nickname || ''}」，但掌盟没有返回近期对局。`);
    battleId = listed.battle_id;
  }
  const d = await who.request('/go/jgame/get_battle_detail',{scene:who.scene, battle_id:String(battleId)});
  const members = Array.isArray(d.member_battle_list) ? d.member_battle_list : [];
  const self = d.specific_user_battle;
  const target = members.find(m => m.nickname === self?.nickname && m.ranking === self?.ranking)
    ?? members.find(m => m.nickname === who.info.nickname);
  if (!target) throw Error('掌盟没有返回这一局的玩家详情。');
  return {who, listed, battleId, d, members, target};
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
  const c = m.charts || {};
  const series = Object.fromEntries([...(c.values_left || []), ...(c.values_right || [])].map(v => [v.title, v.dataArray || []]));
  return {x:c.x_label_values || [], hp:series['血量'] || [], gold:series['金钱'] || [], pop:(series['人口'] || []).map(v => v/10)};
}

export async function battle(args, auth=defaultCookie, transport=fetch, itemNames=equipmentNames) {
  const {who, listed, battleId, d, members, target} = await loadBattle(args, auth, transport);
  const items = await itemNames().catch(() => ({}));

  // 回合对战里的棋子没有中文名，用同一局里带名字的棋子按头像对上。
  const heroes = new Map();
  const learn = p => { if (p?.picture && p.hero_name) heroes.set(p.picture, p.hero_name); };
  for (const m of members) {
    m.piece_list?.forEach(learn);
    for (const r of m.reviews || []) for (const side of [r.discs_top_info, r.discs_bottom_info])
      for (const tab of [side?.menu?.tab_left, side?.menu?.tab_right]) tab?.list?.forEach(learn);
  }
  const heroOf = p => p.hero_name || heroes.get(p.picture) || p.picture?.match(/head_(\w+)\./)?.[1] || `棋子${p.piece_id}`;
  const itemOf = e => items[e.equip_id] || `装备${e.equip_id}`;
  const unit = p => `${heroOf(p)}${p.star_num || 1}★` + (p.equip_list?.length ? `[${p.equip_list.map(itemOf).join(',')}]` : '');
  const board = list => (list || []).map(unit).join(' ');
  const stat = m => m.statistical_data || {};

  const c = curves(target), fought = fights(target);
  const results = new Map((target.stages || []).flatMap(s => s.round_list || []).map(r => [r.round, r]));
  const most = new Map(), itemTimeline = [];
  const rounds = c.x.map((round,i) => {
    const row = {round, hp:c.hp[i], gold:c.gold[i], pop:c.pop[i]};
    const res = results.get(round);
    if (res) { row.result = res.is_win ? '胜' : '负'; if (res.hp_change) row.hpChange = res.hp_change; }
    const f = fought.get(round);
    if (!f) return row;
    const pieces = Object.values(f.mine.piece_map || {});
    row.result ??= f.mine.is_win ? '胜' : '负';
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

  const summary = m => {
    const s = stat(m);
    return {rank:m.ranking, nickname:m.nickname, tier:m.full_rank_title, survivedTo:s.survival_round,
      winRounds:s.win_round, damageToPlayers:s.damage_to_players, remainingGold:s.remaining_gold_coins,
      boardValue:m.piece_list_price ?? s.chess_worth,
      augments:(m.hex_buff_list || []).map(h => h.name), traits:(m.buff_list || []).map(b => b.name), board:board(m.piece_list)};
  };
  const s = stat(target);
  return {
    source:'掌盟单局详情，非公开接口', matchedBy:who.matchedBy,
    game:{battleId:String(d.battle_id ?? battleId), end:Number.isFinite(d.end_time) ? beijing(d.end_time) : undefined,
      mode:d.game_match_type_name, season:d.set_name, minutes:d.duration ? Math.round(d.duration/60) : undefined, players:members.length},
    player:{...summary(target), region:who.info.area_name, lpDelta:listed?.specific_user_battle?.lp_delta || undefined,
      maxWinStreak:s.max_con_win, maxLoseStreak:s.max_con_lose,
      mvp:s.most_valuable_hero_name ? `${s.most_valuable_hero_name} ${s.most_valuable_hero_kill}/${s.most_valuable_hero_death}/${s.most_valuable_hero_assist}` : undefined,
      augments:(target.hex_buff_list || []).map(h => h.desc ? `${h.name}：${h.desc}` : h.name)},
    rounds, itemTimeline,
    others:members.filter(m => m !== target).sort((a,b) => a.ranking - b.ranking).map(m => {
      const k = curves(m);
      return {...summary(m), curve:{rounds:k.x.join(' '), hp:k.hp.join(' '), gold:k.gold.join(' '), pop:k.pop.join(' ')}};
    }),
    note
  };
}
