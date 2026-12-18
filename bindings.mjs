import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {profileFile,locate,defaultCookie,playerStanding,tierValue} from './player.mjs';

// QQ 号（或其他平台的 平台:ID）到掌盟账号的绑定，只存在本机状态目录，文件 600。
// 发消息人由 AstrBot 的 jcc 插件按真实发送者写进隐藏参数 _sender，模型改不了；绑定和解绑只认它。
export const bindingsFile = () => process.env.JCC_BINDINGS || path.join(path.dirname(profileFile()), 'bindings.json');
const KEY = /^(?:\d{5,12}|[a-z][\w-]{0,30}:[\w.@-]{1,80})$/;
export const validKey = key => typeof key === 'string' && KEY.test(key);
const problem = (code, message) => Object.assign(new Error(message), {code});

export async function readBindings(file = bindingsFile()) {
  try {
    const data = JSON.parse(await fs.readFile(file, 'utf8'));
    if (!data || typeof data.users !== 'object' || Array.isArray(data.users)) throw SyntaxError('bad');
    return data;
  } catch (e) {
    if (e.code === 'ENOENT') return {version: 1, users: {}};
    throw Error('绑定记录无法读取或 JSON 格式错误：' + file);
  }
}

// 加锁后读改写，原子替换；改动函数返回 false 表示无需写盘。
export async function updateBindings(change, file = bindingsFile()) {
  await fs.mkdir(path.dirname(file), {recursive: true, mode: 0o700});
  const lock = file + '.lock', temp = `${file}.${randomUUID()}.tmp`;
  let handle;
  for (let i = 0; !handle; i++) {
    try { handle = await fs.open(lock, 'wx', 0o600); }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      // 进程崩溃留下的锁超过 30 秒就清掉。
      const age = await fs.stat(lock).then(s => Date.now() - s.mtimeMs, () => 0);
      if (age > 30000) await fs.rm(lock, {force: true});
      else if (i > 50) throw Error('绑定记录正在被修改，请稍后再试。');
      else await new Promise(r => setTimeout(r, 100));
    }
  }
  try {
    const data = await readBindings(file);
    const result = await change(data.users);
    if (result !== false) {
      await fs.writeFile(temp, JSON.stringify(data, null, 2) + '\n', {mode: 0o600, flag: 'wx'});
      await fs.rename(temp, file);
    }
    return result;
  } finally {
    await handle.close();
    await fs.rm(lock, {force: true});
    await fs.rm(temp, {force: true});
  }
}

const howTo = '在群里对机器人说「绑定掌盟 ID 123456789」即可（掌盟 App「我」页面的数字 ID，保留前导零），也可以说「绑定金铲铲昵称 某某」。';

// 把工具参数换成要查的掌盟账号。优先级：明确给的掌盟 ID 或昵称 > qq 指定的群友 > 发消息人自己 > 本机默认账号。
export async function resolveTarget({appId, nickname, area, qq, _sender, _group}, file = bindingsFile()) {
  if (appId || nickname || area) return {appId, nickname, area};
  const key = qq ?? (validKey(_sender) ? _sender : undefined);
  if (!key) return {};
  const users = (await readBindings(file)).users;
  const b = users[key];
  if (!b?.userId && !b?.appId) {
    throw problem('unbound', qq && qq !== _sender ? `QQ ${qq} 还没有绑定掌盟账号，可以请对方自己绑定，或改用昵称、掌盟 ID 查询。`
      : '你还没有绑定掌盟账号，' + howTo);
  }
  // 本人在某个群里查过，就记下这个群，供群内排行使用。
  if (key === _sender && _group && !(b.groups || []).includes(_group)) {
    await updateBindings(u => { if (!u[key]) return false; u[key].groups = [...new Set([...(u[key].groups || []), _group])]; }, file)
      .catch(() => {});
  }
  return {appId: b.appId, userId: b.userId, via: key === _sender ? '发消息人绑定的账号' : `QQ ${key} 绑定的账号`};
}

const needSender = '绑定只能由本人发起：需要 AstrBot 的 jcc 插件带上发消息人的身份，模型不能代填。';
// 绑定、解绑、查看都只作用于发消息人自己。绑定时找到角色，存下掌盟 ID 和掌盟用户 ID，之后查询不用再搜索。
export async function bind({action='bind',appId,nickname,area,kind='jcc',_sender,_group}, auth=defaultCookie, transport=fetch, file=bindingsFile()) {
  if (!validKey(_sender)) throw Error(needSender);
  if (action === 'show') {
    const b = (await readBindings(file)).users[_sender];
    return b ? {bound:b.name, since:b.boundAt?.slice(0,10)} : {bound:null, note:'你还没有绑定掌盟账号，'+howTo};
  }
  if (action === 'unbind') {
    const old = await updateBindings(u => { const o = u[_sender]; if (!o) return false; delete u[_sender]; return o.name; }, file);
    return old ? {unbound:old} : {unbound:null, note:'你本来就没有绑定掌盟账号。'};
  }
  if (!appId && !nickname) throw Error('请提供要绑定的掌盟 ID，或游戏昵称（大区可选）。'+howTo);
  // 绑的是掌盟账号，金铲铲和云顶之弈共用。按掌盟 ID 绑定时，没有金铲铲名片就看云顶之弈名片。
  let who;
  try { who = await locate({appId,nickname,area,kind}, auth, transport); }
  catch (e) {
    if (!(appId && e.code === 'nocard')) throw e;
    who = await locate({appId, kind:kind === 'jcc' ? 'tft' : 'jcc'}, auth, transport);
  }
  if (!who.account.userId) throw Error('没能确认这个角色属于哪个掌盟账号，请改用掌盟 ID 绑定。');
  const name = `${who.G.label}「${who.info.nickname || '未知昵称'}」（${who.info.area_name || '未知大区'}）`;
  const replaced = await updateBindings(u => {
    const old = u[_sender];
    u[_sender] = {appId:who.account.appId, userId:who.account.userId, name, boundAt:new Date().toISOString(),
      groups:[...new Set([...(old?.groups || []), ...(_group ? [_group] : [])])]};
    return old && old.userId !== who.account.userId ? old.name : null;
  }, file);
  return {bound:name, tier:who.info.tier, matchedBy:who.matchedBy, ...(replaced ? {replaced} : {}),
    ...(who.others.length ? {otherMatches:who.others} : {}),
    note:(who.picked ? who.picked+'绑错了就带上大区或掌盟 ID 重新绑定。' : '')+'绑的是整个掌盟账号，金铲铲和云顶之弈都会用它。以后说「我的战绩」「复盘我最近一局」就查这个账号，换绑直接再绑一次，解绑说「解绑掌盟」。'};
}

// 同段同级都有胜点时才比较胜点，否则并列。
export function rankRows(rows) {
  const buckets = new Map(), unranked = [], standings = [];
  for (const row of rows) {
    const value = tierValue(row.tier);
    if (!value) {
      unranked.push({...row,reason: row.reason || (!row.tier || /^(无|未定级|无段位|暂无段位|未排位|未上榜|暂无|--|-)$/.test(row.tier) ? '暂无段位' : '未识别段位')});
      continue;
    }
    if (!buckets.has(value.level)) buckets.set(value.level,[]);
    buckets.get(value.level).push({row,points:value.points});
  }
  for (const level of [...buckets.keys()].sort((a,b)=>b-a)) {
    const group = buckets.get(level);
    const compare = group.every(x=>x.points!==undefined);
    if (compare) group.sort((a,b)=>b.points-a.points);
    let rank;
    group.forEach(({row,points},i)=>{
      if (!i || (compare && group[i-1].points!==points)) rank=standings.length+1;
      standings.push({...row,rank});
    });
  }
  return {standings,unranked};
}

const reasons = {hidden:'已隐藏战绩',restricted:'当前账号无权查看',nocard:'没有展示这款游戏的名片'};
// 群内排行：本群里绑定过（或用绑定账号查过）的群友，按掌盟可见的金铲铲段位排。没有群信息（本机命令行）时排全部绑定。
export async function leaderboard({limit=20,kind='jcc',_sender,_group}={}, lookup=playerStanding, signal, file=bindingsFile()) {
  const users = (await readBindings(file)).users;
  const members = Object.entries(users).filter(([,b]) => (b.userId || b.appId) && (!_group || (b.groups || []).includes(_group)));
  const rows = [], unavailable = [], seen = new Set();
  for (const [key,b] of members) {
    signal?.throwIfAborted();
    if (seen.has(b.userId || b.appId)) continue;
    seen.add(b.userId || b.appId);
    const self = key === _sender;
    try { rows.push({...await lookup({userId:b.userId, appId:b.appId, limit, kind}), ...(self ? {self} : {})}); }
    catch (err) {
      if (err.code === 'session') throw err;
      unavailable.push({name:b.name, ...(self ? {self} : {}), reason:reasons[err.code] || '查询失败或资料不可见'});
    }
  }
  const {standings,unranked} = rankRows(rows);
  return {source:(_group ? '本群' : '全部')+`绑定账号 + 掌盟可见的${kind === 'tft' ? '云顶之弈' : '金铲铲'}战绩`, asOf:new Date().toISOString(), bound:members.length,
    standings, unranked, unavailable,
    note:(members.length ? '' : '还没有群友绑定掌盟账号。')+'只排绑定过掌盟账号、并在本群绑定或查过自己战绩的群友。'+
      '同段同级缺少胜点时并列。最近 '+limit+' 局中只统计排位，按赛季分组。'};
}
