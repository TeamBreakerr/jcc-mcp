import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {equipmentNames,tftEquipmentNames} from './public.mjs';
// 掌盟里两款游戏的接口：金铲铲（手游）走 jgame，云顶之弈（英雄联盟端游）走 exploit。名片、昵称搜索和翻页方式相同。
export const GAMES = {
  jcc:{label:'金铲铲', card:'jgCard', searchGameId:'jgame', basic:'/go/jgame/get_basic_info', list:'/go/jgame/get_battle_list',
    listKey:'battle_list', userKey:'specific_user_battle', detail:'/go/jgame/get_battle_detail', idKey:'battle_id',
    membersKey:'member_battle_list', ranked:'标准排位', items:equipmentNames},
  tft:{label:'云顶之弈', card:'tftCard', searchGameId:'lol', basic:'/go/exploit/get_basic_info', list:'/go/exploit/get_battle_list',
    listKey:'exploit_list', userKey:'specific_user_exploit', detail:'/go/exploit/get_battle_detail', idKey:'exploit_id',
    membersKey:'member_exploit_list', ranked:'排位赛', items:tftEquipmentNames},
};
const gameOf = kind => GAMES[kind] ?? (()=>{ throw Error('只支持金铲铲（jcc）和云顶之弈（tft）。'); })();
// Private responses stay out of the public cache. Only project selected game fields.
const unavailable = '掌盟未返回可见数据。请检查授权是否有效、目标是否展示了这款游戏的名片和战绩。';
const problem = (code, message) => Object.assign(new Error(message), {code});
export function selectUser(list, appId) {
  const exact = list?.filter(u => String(u.userAppNum ?? u.appNum ?? u.app_num ?? u.lolAppNum) === appId);
  if (exact?.length !== 1 || !exact[0].userId) throw problem('unmatched','无法唯一核对掌盟 ID，已停止。请保留前导零，不使用昵称或游戏 ID。');
  return exact[0].userId;
}
const squash = v => String(v ?? '').replace(/\s+/g,'').toLowerCase();
const matchArea = (card, want) => {
  if (/^\d+$/.test(want)) return String(card.areaId) === want;
  const full = squash(card.areaName);
  return Boolean(want && full.includes(want));
};
const tiers = ['黑铁','黄铜','白银','黄金','铂金','翡翠','钻石','大师','宗师','王者'];
const divisions = {I:1,II:2,III:3,IV:4,V:5,一:1,二:2,三:3,四:4,五:5};
const tierPattern = /^(?:坚韧黑铁|黑铁|英勇黄铜|黄铜|不屈白银|白银|荣耀黄金|黄金|华贵铂金|铂金|流光翡翠|翡翠|璀璨钻石|钻石|超凡大师|大师|傲[世视]宗师|宗师|最强王者|王者)(IV|III|II|I|V|[一二三四五1-5])?$/u;
export function tierValue(text) {
  if (typeof text!=='string') return null;
  const normalized = text.normalize('NFKC').trim().toUpperCase().replace('白金','铂金').replace('青铜','黄铜');
  const points = normalized.match(/(\d{1,5})\s*(?:胜点|LP|点)$/);
  const value = (points ? normalized.slice(0,points.index) : normalized).replace(/\s+/g,'');
  const match = value.match(tierPattern);
  if (!match) return null;
  const major = tiers.findIndex(t=>value.includes(t));
  const div = divisions[match[1]] ?? Number(match[1] || 0);
  if (major<0 || (major<7 && !div)) return null;
  return {level:major*10-div,points:points ? Number(points[1]) : undefined};
}
// 同名角色之间挑一个展示时用；「暂无段位」或认不出的排最后。
const tierRank = tier => tierValue(tier)?.level ?? -Infinity;
// 云顶之弈是 Riot ID「名字#编号」，只写名字也算一致。
const bare = v => squash(v).replace(/#[^#]*$/,'');
const quality = (c, nickname) => c.gameNickName === nickname ? 3 :
  squash(c.gameNickName) === squash(nickname) || (!nickname.includes('#') && bare(c.gameNickName) === squash(nickname)) ? 2 :
  squash(c._userName) === squash(nickname) ? 1 : 0;
// 昵称只在同一大区内唯一。按「在指定大区内 > 金铲铲昵称完全一致 > 忽略大小写一致 > 掌盟/微信昵称一致 > 搜索顺序」排好候选，
// 由调用方在最靠前的一组里再按段位挑一个展示，不让用户反复确认大区。
export function rankRoles(cards, nickname, area, label='金铲铲') {
  const want = squash(area);
  const found = cards.map((c,i) => ({c, i, q:c?.gameNickName ? quality(c,nickname) : 0, inArea:!want || matchArea(c,want)}))
    .filter(x => x.q);
  if (found.length) return found.sort((a,b) => b.inArea-a.inArea || b.q-a.q || a.i-b.i);
  const hinted = cards.filter(c => c?._userDesc?.includes(nickname) && c?.gameNickName && c.gameNickName !== nickname);
  const hint = hinted.length ? `；另有掌盟搜索关联到主名片 ${hinted.map(c => `${c.areaName || ''}「${c.gameNickName}」`).join('、')}（可能已改名或主名片绑定了其他角色）` : '';
  throw problem('unmatched',`掌盟搜索没有找到昵称为「${nickname}」的${label}角色` + hint +
    '。掌盟只按完整昵称搜索（大小写不限，不支持只写一部分），也不收录所有玩家；搜不到时请改用掌盟 ID。');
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

const ORIGIN = 'https://mlol.qt.qq.com';
const UA = 'lolapp/12.8.1 (Android)';
const expired = '掌盟登录已失效，需要重新扫码授权。';
export const profileFile = () => process.env.JCC_PROFILE || path.join(os.homedir(), '.local/share/jcc-mcp/profile.json');
// 用户本人登记的默认掌盟 ID，只存在本机，不进仓库。
export async function defaultAppId(file=profileFile()) {
  let id;
  try { id = JSON.parse(await fs.readFile(file,'utf8')).defaultAppId; }
  catch (e) { if (e.code !== 'ENOENT') throw Error('默认账号配置无法读取：'+file); }
  if (id === undefined) throw Error('请提供掌盟 ID 或游戏昵称。本机还没有登记默认账号。');
  if (!/^\d{1,24}$/.test(String(id))) throw Error('默认账号配置里的掌盟 ID 格式不对：'+file);
  return String(id);
}
// 本机查询缓存，都是为了少用掌盟搜索（搜索有频率限制）：
// ids 掌盟 ID → 掌盟用户 ID，对应关系不会变；names 昵称（加大区）→ 当时选中的账号，保留 7 天；
// limits 某类搜索被限流后的冷却截止时间，冷却期间不再去搜。
export const idsFile = () => process.env.JCC_IDS || path.join(path.dirname(profileFile()), 'ids.json');
export const NAME_TTL = 7 * 86400_000, COOLDOWN = 10 * 60_000;
const NAME_MAX = 500;
async function readCache() {
  let raw;
  try { raw = JSON.parse(await fs.readFile(idsFile(),'utf8')); } catch { raw = {}; }
  if (!raw || typeof raw !== 'object') raw = {};
  // 旧格式只有平铺的 掌盟 ID → 用户 ID。
  if (!raw.ids) return {ids:Object.fromEntries(Object.entries(raw).filter(([,v]) => typeof v === 'string')), names:{}, limits:{}};
  return {ids:raw.ids || {}, names:raw.names || {}, limits:raw.limits || {}};
}
async function updateCache(change) {
  const file = idsFile(), tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    const c = await readCache();
    if (change(c) === false) return;
    const now = Date.now();
    c.names = Object.fromEntries(Object.entries(c.names).filter(([,v]) => now - v.at < NAME_TTL)
      .sort((a,b) => b[1].at - a[1].at).slice(0, NAME_MAX));
    c.limits = Object.fromEntries(Object.entries(c.limits).filter(([,v]) => v > now));
    await fs.mkdir(path.dirname(file), {recursive:true, mode:0o700});
    await fs.writeFile(tmp, JSON.stringify(c), {mode:0o600});
    await fs.rename(tmp, file);
  } catch { await fs.rm(tmp, {force:true}).catch(()=>{}); }
}
const cooling = until => problem('limited',
  `掌盟搜索暂时被限流（操作太频繁），约 ${Math.max(1, Math.ceil((until - Date.now()) / 60000))} 分钟后再试。已绑定的账号不需要搜索，不受影响。`);
export const sessionFile = () => process.env.JCC_ZM_SESSION || path.join(os.homedir(), '.local/share/jcc-mcp/secrets/mlol-session.json');

export function sessionCookie(s) {
  const isWx = s.channel === 'wx' || s.acctype === 'wx';
  const head = isWx
    ? [['appid', s.appid || 'wx5a4a8ac0fd48303a'], ['acctype', 'wx']]
    : (s.uin ? [['uin', 'o' + s.uin], ['appid', '100543809'], ['acctype', 'qc']] : []);
  const pairs = [['clientType', '9'], ...head,
    ['openid', s.openid], ['access_token', s.access_token || s.wt || ''],
    ['userId', s.user_id], ['accountType', String(s.account_type || 5)], ['tid', s.wt]];
  return pairs.map(([k, v]) => `${k}=${v}`).join('; ') + ';';
}

async function call(transport, route, cookie, body) {
  const res = await transport(ORIGIN+route, {
    method:body?'POST':'GET', redirect:'error', signal:AbortSignal.timeout(8000),
    headers:{cookie,'user-agent':UA,'content-type':'application/json'}, body:body ? JSON.stringify(body) : undefined
  });
  if (!res.ok) throw Error(`掌盟请求失败：HTTP ${res.status}`);
  return res.json();
}

// Renews the 30-minute web ticket and the weekly client ticket before they lapse, then saves them back.
export async function freshSession(file=sessionFile(), transport=fetch, now=Date.now()) {
  let s;
  try { s = JSON.parse(await fs.readFile(file,'utf8')); }
  catch (e) { if (e.code==='ENOENT') return null; throw Error('掌盟登录凭证文件无法读取。'); }
  const base = Date.parse(s.logged_in_at) || 0;
  const due = (at, span) => span > 0 && now >= (at ?? base) + span*800;
  const renew = async route => {
    const env = await call(transport, route, sessionCookie(s), {config_params:{lang_type:0}, ct:s.ct, user_id:s.user_id});
    const info = env.data?.ct_info ?? env.data;
    if (env.result !== 0 || !info) throw Error(expired);
    return info;
  };
  let changed = false;
  if (due(s.ct_at, s.refresh_ct_span)) {
    const info = await renew('/go/auth/refresh_client_ticket');
    if (!info.ct) throw Error(expired);
    s.ct = info.ct; s.ct_at = now; s.refresh_ct_span = Number(info.refresh_ct_span) || s.refresh_ct_span;
    if (info.wt) { s.wt = info.wt; s.wt_at = now; }
    changed = true;
  }
  if (due(s.wt_at, s.refresh_wt_span)) {
    const info = await renew('/go/auth/get_web_ticket');
    if (!info.wt) throw Error(expired);
    s.wt = info.wt; s.wt_at = now; s.refresh_wt_span = Number(info.refresh_wt_span) || s.refresh_wt_span;
    changed = true;
  }
  const isWx = s.channel === 'wx' || s.acctype === 'wx';
  if (isWx && s.openid && due(s.at_at, s.refresh_at_span || 3600)) {
    try {
      const env = await call(transport, '/go/auth/refresh_third_token', sessionCookie(s),
        {type:'wx', uuid:s.user_id, openid:s.openid});
      if (env.result === 0 && env.data?.access_token) {
        s.access_token = env.data.access_token;
        s.at_at = now;
        s.refresh_at_span = Number(env.data.time_interval) || s.refresh_at_span || 3600;
        changed = true;
      }
    } catch {}
  }
  if (changed) {
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(s), {mode:0o600});
    await fs.rename(tmp, file);
  }
  return s;
}

export async function defaultCookie() {
  if (process.env.JCC_ZM_COOKIE) return process.env.JCC_ZM_COOKIE;
  const s = await freshSession();
  return s && sessionCookie(s);
}

export async function player(args, auth=defaultCookie, transport=fetch, itemNames) {
  return lookupPlayer(args, auth, transport, itemNames);
}

// A leaderboard requests no equipment data and never returns individual battles.
export async function playerStanding(args, auth=defaultCookie, transport=fetch) {
  const {nickname,region,tier,summary,returned} = await lookupPlayer(args, auth, transport, null);
  const mode = gameOf(args.kind ?? 'jcc').ranked;
  const ranked = summary.filter(g=>g.mode === mode && g.played)
    .map(({season,played,average,firstPct,top4Pct})=>({season,played,average,firstPct,top4Pct}));
  return {nickname,region,tier,returned,ranked};
}

// 找到要查的角色：默认账号、掌盟 ID、绑定时存下的掌盟用户 ID，或昵称（大区可选）。战绩列表和单局详情共用。
// userId 来自绑定记录，可以跳过搜索，掌盟搜索限流时也能查。
export async function locate({appId,nickname,area,userId,via,kind='jcc'}, auth=defaultCookie, transport=fetch) {
  const G = gameOf(kind);
  const usedDefault = !appId && !nickname && !area && !userId;
  if (usedDefault) appId = await defaultAppId();
  if (userId) { nickname = area = undefined; }
  else if (!appId === !nickname || (appId && area)) throw Error('请只提供一种查询方式：掌盟 ID，或昵称（大区可选）。');
  let cookie;
  try { cookie = typeof auth === 'function' ? await auth() : auth; }
  catch (e) { throw problem('session', e.message === expired ? expired : '掌盟登录状态无法读取或续期，请检查网络和本机授权。'); }
  if (!cookie) throw problem('session','掌盟查询未启用。需要先在本机运行扫码登录，禁止将凭据作为工具参数或聊天消息发送。');
  async function request(route, body) {
    let env;
    try { env = await call(transport, route, cookie, body); } catch { throw Error(unavailable); }
    if (env?.result === 1001) throw problem('session',expired);
    if (env?.result === 100) throw problem('restricted',`掌盟限制访问：${env.msg || '目标隐藏了战绩或当前账号无权查看'}`);
    if (/search limit/.test(env?.err_msg || env?.errMsg || '')) throw problem('limited','掌盟搜索暂时被限流。');
    if (env?.result !== 0 || !env.data) throw Error(unavailable + (env?.msg ? `（${env.msg}）` : ''));
    return env.data;
  }
  // 每类搜索（通用、按游戏）分别冷却：被限流一次就停 10 分钟，不反复去撞。
  async function search(keyWord, extra={}) {
    const variant = extra.gameId || 'all', until = (await readCache()).limits[variant];
    if (until > Date.now()) throw cooling(until);
    try {
      return await request('/go/customize_search/search_type_keyword?'+
        new URLSearchParams({keyWord, searchType:'1', page:'0', pageSize:'10', ...extra}));
    } catch (e) {
      if (e.code !== 'limited') throw e;
      const next = Date.now() + COOLDOWN;
      await updateCache(c => { c.limits[variant] = next; });
      throw cooling(next);
    }
  }
  const cardOf = async uuid => (await request('/go/mine/card/get_list',{gameToken:'$GAME_TOKEN$',scene:'',uuid}))[G.card];
  const sceneOf = card => URL.parse(card?.intent)?.searchParams.get('scene');
  const basicOf = card => {
    const scene = sceneOf(card);
    if (!scene) throw Error(unavailable);
    return request(G.basic,{scene});
  };
  let card, info, pick, ranked = [], others = [], fresh = false;
  const infos = new Map();
  const nameKey = `${kind}|${squash(nickname)}|${squash(area)}`;
  if (userId) card = await cardOf(userId);
  else if (appId) {
    userId = (await readCache()).ids[appId];
    if (typeof userId !== 'string') {
      userId = selectUser((await search(appId)).userList, appId);
      await updateCache(c => { c.ids[appId] = userId; });
    }
    card = await cardOf(userId);
  }
  else {
    // 7 天内按同样的昵称（和大区）查过，就直接用当时选中的账号；对方改了游戏昵称就重新搜。
    const hit = (await readCache()).names[nameKey];
    if (hit?.userId && Date.now() - hit.at < NAME_TTL) {
      let c;
      try { c = await cardOf(hit.userId); } catch (e) { if (e.code === 'session') throw e; }
      if (c?.gameNickName && (hit.q < 2 || quality(c, nickname) >= 2)) {
        card = c; userId = hit.userId; appId = hit.appId; pick = {q:hit.q, inArea:hit.inArea}; others = hit.others || [];
      }
    }
  }
  if (!card && !userId && !appId) {
    fresh = true;
    const seenIds = new Set();
    const cards = [];
    const collect = async list => {
      for (const u of (list || []).filter(u => u.userId && !seenIds.has(u.userId)).slice(0,10)) {
        seenIds.add(u.userId);
        try {
          const c = await cardOf(u.userId);
          if (c) cards.push({...c, _userName:u.userName, _userDesc:u.userDesc, _userId:u.userId,
            _appNum:u.userAppNum == null ? undefined : String(u.userAppNum)});
        } catch (e) { if (e.code !== 'restricted') throw e; }
      }
    };
    // 先用通用搜索：它也能找到不在游戏昵称索引里的角色（比如本人的号）。已经找到昵称一致（指定大区时要在该大区）的角色，
    // 就不再搜游戏昵称索引，省一次搜索；否则再搜一次。云顶之弈的 Riot ID 只用 # 前的名字搜。
    // 某类搜索被限流时，另一类照常用。
    const keyword = nickname.replace(/#[^#]*$/, '') || nickname;
    const want = squash(area);
    const enough = () => cards.some(c => quality(c, nickname) >= 2 && (!want || matchArea(c, want)));
    let limited;
    for (const extra of [{}, {gameId:G.searchGameId}]) {
      if (enough()) break;
      try { await collect((await search(keyword, extra)).userList); }
      catch (e) { if (e.code !== 'limited') throw e; limited = e; }
    }
    if (limited && !cards.length) throw limited;
    ranked = rankRoles(cards, nickname, area, G.label);
    const top = ranked.filter(x => x.inArea === ranked[0].inArea && x.q === ranked[0].q).slice(0,5);
    if (top.length > 1) for (const x of top) {
      try { infos.set(x, await basicOf(x.c)); } catch (e) { if (e.code === 'session') throw e; }
    }
    pick = top.reduce((best,x) => tierRank(infos.get(x)?.tier) > tierRank(infos.get(best)?.tier) ? x : best);
    card = pick.c;
    info = infos.get(pick);
    userId = card._userId;
    appId = card._appNum;
    others = ranked.filter(x => x !== pick).slice(0,5)
      .map(x => ({nickname:x.c.gameNickName, region:x.c.areaName, ...(infos.get(x)?.tier ? {tier:infos.get(x).tier} : {})}));
  }
  const scene = sceneOf(card);
  if (!card) throw problem('nocard',`这个掌盟账号没有展示${G.label}名片。`);
  if (!scene) throw Error(unavailable);
  info ??= await basicOf(card);
  if (nickname && (info.nickname !== card.gameNickName || squash(info.area_name) !== squash(card.areaName))) {
    throw problem('unmatched','掌盟名片与角色资料不一致，已停止查询。');
  }
  if (fresh && userId) await updateCache(c => {
    c.names[nameKey] = {userId, appId, q:pick.q, inArea:pick.inArea, others, at:Date.now()};
    if (appId) c.ids[appId] = userId;
  });
  const named = pick?.q === 1 ? '掌盟/微信昵称' : '昵称';
  const matchedBy = via ?? (usedDefault ? '默认账号（本人）' : !nickname ? '掌盟 ID' :
    area ? (pick.inArea ? '大区加'+named : `${named}（「${area}」没有同名角色，改选其他大区）`) : named);
  const picked = others.length ? `同名角色共 ${others.length+1} 个，已${area && pick.inArea ? '在指定大区内' : ''}按段位自动选了一个，其他的见 otherMatches。` : '';
  return {request, scene, info, matchedBy, others, picked, account:{appId, userId}, kind, G};
}

// 按时间倒序翻页，拿够 want 局或翻到底为止。
export async function battlePages(request, scene, want, G=GAMES.jcc) {
  const battles = [];
  let baton;
  while (battles.length < want) {
    const page = await request(G.list,{scene,filter:'all',...(baton ? {baton} : {})});
    if (page.is_hide_battle) throw problem('hidden',`掌盟限制访问：目标隐藏了${G.label}战绩。`);
    // 云顶之弈没有对局时整个字段都不返回。
    const list = page[G.listKey] ?? (G === GAMES.tft ? [] : undefined);
    if (!Array.isArray(list)) throw Error(unavailable);
    if (!list.length) break;
    battles.push(...list);
    if (!page.next_baton || page.next_baton === baton) break;
    baton = page.next_baton;
  }
  return battles;
}
export const beijing = s => new Date(s*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});

// 装备名：记录里自带的名字 > 按装备 ID 查当前赛季资料 > 按图标文件名查。
const imageKey = url => typeof url === 'string' ? url.split('/').pop().replace(/\.\w+$/,'').toLowerCase() : undefined;
export const itemName = (e, items) => e.equip_name || e.name || items[e.equip_id] || items[imageKey(e.equip_img || e.picture)] ||
  (e.equip_id ? `装备${e.equip_id}` : null);
async function lookupPlayer({appId,nickname,area,userId,via,kind='jcc',limit=20}, auth, transport, itemNames) {
  const {request, scene, info, matchedBy, others, picked, G} = await locate({appId,nickname,area,userId,via,kind}, auth, transport);
  if (itemNames === undefined) itemNames = G.items;
  const battles = await battlePages(request, scene, limit, G);
  if (!battles.length && itemNames) throw Error(`已找到 ${info.area_name || ''}「${info.nickname || ''}」，但掌盟没有返回近期${G.label}对局，可能最近没有打过。`);
  const items = itemNames ? await itemNames().catch(() => ({})) : {};
  const rows = battles.slice(0,limit).map(b=>{
    const u = b[G.userKey];
    const record = {season:b.set_name,mode:b.game_match_type_name,rank:Number(u?.ranking)};
    if (!itemNames) return {...record,units:[]};
    // 金铲铲列表的 end_time 实为开局时间；云顶之弈列表的 end_time 是结束时间。
    const time = Number.isFinite(b.end_time) ? beijing(b.end_time) : undefined;
    return {...record,...(G === GAMES.tft ? {end:time} : {start:time}), lpDelta:u?.lp_delta || undefined,
      units:(u?.piece_list || []).filter(p=>p.hero_name).map(p=>({name:p.hero_name, stars:p.star_num,
        items:(p.equips?.length ? p.equips : p.equip_list || []).map(e=>itemName(typeof e === 'object' ? e : {equip_id:e}, items)).filter(Boolean)}))};
  });
  return {source:`掌盟${G.label}名片，非公开接口`, game:G.label, matchedBy, nickname:info.nickname, region:info.area_name, tier:info.tier,
    ...(others.length ? {otherMatches:others} : {}),
    requested:limit, returned:rows.length, note:picked+'按时间倒序统计最近的可见记录。'+(G === GAMES.tft
      ? 'end 为结束时间（北京时间）。掌盟只保留云顶之弈最近一段时间的对局，很久没打的玩家列表为空。'
      : 'start 为开局时间（北京时间），掌盟字段名虽叫 end_time，实为开局时间。装备名按当前赛季资料翻译。')+'前四率只适用于八人模式。', summary:summarize(rows), rows};
}
