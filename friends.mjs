import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {defaultAppId,playerStanding,profileFile,tierValue} from './player.mjs';
export {tierValue};

const name = z.string().trim().min(1).max(30).regex(/^[^\p{Cc}]+$/u);
const alias = name.optional();
export const member = z.union([
  z.strictObject({appId:z.string().regex(/^\d{1,24}$/),alias}),
  z.strictObject({nickname:name,area:name.max(20).optional(),alias})
]);
const rosterPath = () => process.env.JCC_FRIENDS || path.join(path.dirname(profileFile()),'friends.json');
const keyOf = x => x.appId ? 'id:'+x.appId : JSON.stringify([x.nickname,(x.area ?? '').replace(/\s/g,'').toLowerCase()]);

function validate(entries) {
  if (!Array.isArray(entries)) throw Error('名单应为数组。');
  return entries.map((x,i)=>{
    const parsed = member.safeParse(x);
    if (!parsed.success) throw Error(`第 ${i+1} 项无效。请提供字符串掌盟 ID（保留前导零），或昵称（大区可选），可附备注。`);
    return parsed.data;
  });
}
export async function readFriends(file=rosterPath()) {
  try { return validate(JSON.parse(await fs.readFile(file,'utf8'))); }
  catch(e) {
    if (e.code==='ENOENT') return [];
    if (e instanceof SyntaxError || e.code) throw Error('好友名单无法读取或 JSON 格式错误。');
    throw e;
  }
}
export async function friends() {
  const members = await readFriends();
  return {source:'本机登记名单，未同步游戏好友',count:members.length,members};
}

// CLI-only mutations. A failed edit leaves the previous roster intact.
export async function editFriends(action,entries,file=rosterPath()) {
  if (!['add','remove'].includes(action)) throw Error('仅支持 add 或 remove。');
  const input = validate(entries);
  if (!input.length) throw Error('没有输入好友。');
  const dir = path.dirname(file);
  await fs.mkdir(dir,{recursive:true,mode:0o700});
  const temp = file+'.'+randomUUID()+'.tmp';
  const lock = file+'.lock';
  const handle = await fs.open(lock,'wx',0o600).catch(e=>{
    if(e.code==='EEXIST') throw Error('名单正在编辑，请稍后再试。');
    throw e;
  });
  try {
    const previous = await readFriends(file);
    const byKey = new Map(previous.map(x=>[keyOf(x),x]));
    for (const x of input) {
      const key = keyOf(x);
      if (action==='add') byKey.set(key,{...byKey.get(key),...x});
      else byKey.delete(key);
    }
    const next = [...byKey.values()];
    if (JSON.stringify(previous)!==JSON.stringify(next)) {
      await fs.writeFile(temp,JSON.stringify(next,null,2)+'\n',{mode:0o600,flag:'wx'});
      await fs.rename(temp,file);
    }
    return {previous:previous.length,count:next.length};
  } finally {
    await handle.close();
    await fs.rm(lock,{force:true});
    await fs.rm(temp,{force:true});
  }
}

// Compare points only when everyone in the same division has a known value.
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

const reasons = {hidden:'已隐藏战绩',restricted:'当前账号无权查看',unmatched:'未能唯一核对角色，请使用掌盟 ID'};
export async function leaderboard({members,includeSelf=true,limit=20}={},lookup=playerStanding,signal) {
  const roster = members===undefined ? await readFriends() : validate(members);
  const targets = new Map();
  if (includeSelf) {
    const appId = await defaultAppId();
    targets.set(keyOf({appId}),{appId,self:true});
  }
  for (const x of roster) if (!targets.has(keyOf(x))) targets.set(keyOf(x),x);
  const rows=[],unavailable=[], seen=new Set();
  let duplicates=roster.length+Number(includeSelf)-targets.size;
  for (const {alias,self=false,...query} of targets.values()) {
    signal?.throwIfAborted();
    let data;
    try { data = await lookup({...query,limit}); }
    catch (err) {
      if (err.code==='session') throw err;
      const label=alias || (self?'本人':query.nickname || '掌盟 ID 尾号 '+query.appId.slice(-4));
      unavailable.push({label,area:query.area,self,reason:reasons[err.code] || '查询失败或资料不可见'});
      continue;
    }
    if (!data.nickname || !data.region) {
      unavailable.push({label:alias || (self?'本人':'名单成员'),self,reason:'角色资料不完整'});
      continue;
    }
    const key=keyOf({nickname:data.nickname,area:data.region});
    if (seen.has(key)) { duplicates++; continue; }
    seen.add(key);
    rows.push({...data,alias,self});
  }
  const {standings,unranked} = rankRows(rows);
  const rankedFriends=standings.filter(r=>!r.self).length;
  const me=standings.find(r=>r.self);
  if (!rankedFriends && me) delete me.rank;
  return {
    source:members===undefined?'本机登记名单 + 掌盟可见战绩':'本次指定名单 + 掌盟可见战绩',
    asOf:new Date().toISOString(),registered:roster.length,duplicates,rankedFriends,
    selfRank:rankedFriends && me ? me.rank : null,standings,unranked,unavailable,
    note: (!roster.length?'尚未登记好友。':!rankedFriends?'暂无可参与排名的好友。':'')+
      '仅比较名单中可见的角色，未自动同步游戏好友。同段同级缺少胜点时并列。最近 '+limit+' 局中只统计标准排位，按赛季分组。'
  };
}
