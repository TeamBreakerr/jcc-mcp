// Private responses stay out of the public cache. Only project selected game fields.
const unavailable = '掌盟未返回可见数据。请检查授权是否有效、目标是否展示金铲铲名片和战绩。';
export function selectUser(list, appId) {
  const exact = list?.filter(u => String(u.appNum ?? u.app_num ?? u.lolAppNum) === appId);
  if (exact?.length !== 1 || !exact[0].userId) throw Error('无法唯一核对掌盟 ID，已停止。请保留前导零，不使用昵称或游戏 ID。');
  return exact[0].userId;
}
export function summarize(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = JSON.stringify([row.season,row.mode]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return Array.from(groups.values(), group => {
    const valid = group.filter(r=>Number.isInteger(r.rank) && r.rank>=1 && r.rank<=8);
    const played = valid.length;
    const result = {season:group[0].season,mode:group[0].mode,played,unranked:group.length-played};
    if (!played) return result;
    const avg = values => +(values.reduce((a,b)=>a+b,0)/values.length).toFixed(2);
    const unitRanks = new Map();
    for (const row of valid) {
      for (const name of new Set(row.units.map(h=>h.name))) {
        if (!unitRanks.has(name)) unitRanks.set(name,[]);
        unitRanks.get(name).push(row.rank);
      }
    }
    const byUnit = Array.from(unitRanks, ([name,ranks])=>({ name, games:ranks.length, average:avg(ranks) }));
    return {...result, average:avg(valid.map(r=>r.rank)), firstPct:avg(valid.map(r=>r.rank===1?100:0)),
      top4Pct:avg(valid.map(r=>r.rank<=4?100:0)), frequentUnits:byUnit.sort((a,b)=>b.games-a.games).slice(0,10)};
  });
}

export async function player({appId,limit=20}, cookie=process.env.JCC_ZM_COOKIE, transport=fetch) {
  if (!cookie) throw Error('掌盟查询未启用。需要单独配置授权会话，禁止将凭据作为工具参数或聊天消息发送。');
  async function request(path, body) {
    let data;
    try {
      const res = await transport('https://mlol.qt.qq.com'+path, {
        method:body?'POST':'GET', redirect:'error', signal:AbortSignal.timeout(8000),
        headers:{cookie,'content-type':'application/json'}, body:body ? JSON.stringify(body) : undefined
      });
      if (!res.ok) throw Error();
      data = (await res.json()).data;
    } catch { throw Error(unavailable); }
    if (!data) throw Error(unavailable);
    return data;
  }
  const q = new URLSearchParams({keyWord:appId, searchType:'1', page:'0', pageSize:'10'});
  const users = await request('/go/customize_search/search_type_keyword?'+q);
  const uuid = selectUser(users.userList,appId);
  const card = await request('/go/mine/card/get_list',{gameToken:'$GAME_TOKEN$',scene:'',uuid});
  const scene = URL.parse(card.jgCard?.intent)?.searchParams.get('scene');
  if (!scene) throw Error(unavailable);
  const info = await request('/go/jgame/get_basic_info',{scene});
  const {battle_list} = await request('/go/jgame/get_battle_list',{scene,filter:'all'});
  if (!Array.isArray(battle_list) || !battle_list.length) throw Error(unavailable);
  const rows = battle_list.slice(0,limit).map(b=>{
    const u = b.specific_user_battle;
    return {season:b.set_name, mode:b.game_match_type_name, end:b.end_time, rank:Number(u?.ranking),
      units:(u?.piece_list || []).filter(p=>p.hero_name).map(p=>({name:p.hero_name, stars:p.star_num,
        items:(p.equip_list||[]).map(e=>e.equip_name||e.name).filter(Boolean)}))};
  });
  return {source:'掌盟金铲铲名片，非公开接口', nickname:info.nickname, region:info.area_name, tier:info.tier,
    requested:limit, returned:rows.length, note:'仅统计接口首批可见记录。前四率只适用于八人模式。', summary:summarize(rows), rows};
}
