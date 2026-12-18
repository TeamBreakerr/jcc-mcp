import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {bind,readBindings,resolveTarget,leaderboard,rankRows,validKey} from '../bindings.mjs';
import {player,tierValue} from '../player.mjs';

async function tmp(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'jcc-bind-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  return path.join(dir,'bindings.json');
}
const route = table => {
  const calls = [];
  const transport = async (url,o) => {
    const u = new URL(url);
    calls.push({path:u.pathname,query:u.searchParams,body:o.body && JSON.parse(o.body)});
    const reply = table[u.pathname];
    return Response.json({result:0,data:typeof reply === 'function' ? reply(u,o.body && JSON.parse(o.body)) : reply});
  };
  return {calls,transport};
};

test('sender keys accept QQ numbers and prefixed platform IDs only',()=>{
  for (const ok of ['12345','123456789','weixin_personal:o9cq_x@im.wechat']) assert.ok(validKey(ok),ok);
  for (const bad of ['1234','abc','',undefined,123456,'../x','a:']) assert.ok(!validKey(bad),String(bad));
});

test('binding needs the plugin-provided sender, stores the 掌盟 user and never the session',async t=>{
  const file = await tmp(t);
  await assert.rejects(bind({appId:'00123'},'c',()=>assert.fail(),file),/本人发起/);
  await assert.rejects(bind({_sender:'12345'},'c',()=>assert.fail(),file),/掌盟 ID/);
  const {calls,transport} = route({
    '/go/customize_search/search_type_keyword':{userList:[{userId:'uid-1',userAppNum:'00123'}]},
    '/go/mine/card/get_list':{jgCard:{intent:'qtpage://jgame/battle?scene=s1'}},
    '/go/jgame/get_basic_info':{nickname:'甲',area_name:'IOS一区',tier:'钻石I'}});
  const out = await bind({appId:'00123',_sender:'12345',_group:'777'},'cookie',transport,file);
  assert.equal(out.bound,'金铲铲「甲」（IOS一区）');
  assert.equal(out.tier,'钻石I');
  assert.doesNotMatch(JSON.stringify(out),/uid-1|00123|s1/);
  assert.equal((await fs.stat(file)).mode & 0o777,0o600);
  const saved = (await readBindings(file)).users['12345'];
  assert.deepEqual([saved.appId,saved.userId,saved.groups],['00123','uid-1',['777']]);
  assert.doesNotMatch(await fs.readFile(file,'utf8'),/cookie|scene/);
  assert.equal(calls.length,3);

  // 绑定后查自己：不再搜索，直接用存下的掌盟用户 ID。
  const after = route({
    '/go/mine/card/get_list':(u,b)=>{ assert.equal(b.uuid,'uid-1'); return {jgCard:{intent:'qtpage://jgame/battle?scene=s1'}}; },
    '/go/jgame/get_basic_info':{nickname:'甲',area_name:'IOS一区',tier:'钻石I'},
    '/go/jgame/get_battle_list':{battle_list:[{specific_user_battle:{ranking:1,piece_list:[]}}]}});
  const target = await resolveTarget({_sender:'12345',_group:'888'},file);
  const mine = await player({...target,limit:1},'cookie',after.transport,async()=>({}));
  assert.equal(mine.matchedBy,'发消息人绑定的账号');
  assert.ok(!after.calls.some(c=>c.path.includes('search')));
  assert.deepEqual((await readBindings(file)).users['12345'].groups,['777','888']);

  assert.deepEqual(await bind({action:'show',_sender:'12345'},'c',()=>assert.fail(),file),{bound:'金铲铲「甲」（IOS一区）',since:saved.boundAt.slice(0,10)});
  assert.deepEqual(await bind({action:'unbind',_sender:'12345'},'c',()=>assert.fail(),file),{unbound:'金铲铲「甲」（IOS一区）'});
  assert.equal((await bind({action:'unbind',_sender:'12345'},'c',()=>assert.fail(),file)).unbound,null);
  assert.equal((await bind({action:'show',_sender:'12345'},'c',()=>assert.fail(),file)).bound,null);
});

test('targets: explicit lookups win, other members need their own binding, CLI falls back to the default',async t=>{
  const file = await tmp(t);
  await fs.writeFile(file,JSON.stringify({version:1,users:{'22222':{appId:'009',userId:'u9',name:'乙（区）'}}}));
  assert.deepEqual(await resolveTarget({nickname:'丙',qq:'22222',_sender:'11111'},file),{appId:undefined,nickname:'丙',area:undefined});
  assert.deepEqual(await resolveTarget({},file),{});
  assert.deepEqual(await resolveTarget({_sender:'bad key'},file),{});
  assert.equal((await resolveTarget({qq:'22222',_sender:'11111'},file)).via,'QQ 22222 绑定的账号');
  await assert.rejects(resolveTarget({_sender:'11111'},file),e=>e.code==='unbound' && /你还没有绑定.*绑定掌盟 ID/.test(e.message));
  await assert.rejects(resolveTarget({qq:'33333',_sender:'11111'},file),/QQ 33333 还没有绑定/);
  await fs.writeFile(file,'{bad');
  await assert.rejects(resolveTarget({_sender:'11111'},file),/JSON/);
});

test('group leaderboard ranks members bound in this group and never searches',async t=>{
  const file = await tmp(t);
  await fs.writeFile(file,JSON.stringify({version:1,users:{
    '11111':{userId:'a',name:'甲（区）',groups:['g1']},'22222':{userId:'b',name:'乙（区）',groups:['g1','g2']},
    '33333':{userId:'c',name:'丙（区）',groups:['g2']},'44444':{userId:'a',name:'甲小号（区）',groups:['g1']}}}));
  const seen = [];
  const lookup = async ({userId}) => {
    seen.push(userId);
    if (userId === 'b') throw Object.assign(Error('x'),{code:'hidden'});
    return {nickname:userId,tier:'钻石I'};
  };
  const out = await leaderboard({_group:'g1',_sender:'11111'},lookup,undefined,file);
  assert.deepEqual(seen,['a','b']);
  assert.equal(out.bound,3);
  assert.deepEqual(out.standings.map(r=>[r.nickname,r.rank,r.self]),[['a',1,true]]);
  assert.deepEqual(out.unavailable,[{name:'乙（区）',reason:'已隐藏战绩'}]);
  assert.equal((await leaderboard({},lookup,undefined,file)).bound,4);
});

test('tier sorting handles Chinese and Roman division numerals, points and ties',()=>{
  const tiers=['黄金一','华贵铂金 IV','流光翡翠Ⅱ','璀璨钻石 Ⅳ','钻石4','钻石I','超凡大师 30胜点','大师100LP','宗师','最强王者','未知',''];
  const {standings,unranked}=rankRows(tiers.map(tier=>({tier})));
  assert.deepEqual(standings.map(r=>r.tier),['最强王者','宗师','大师100LP','超凡大师 30胜点','钻石I','璀璨钻石 Ⅳ','钻石4','流光翡翠Ⅱ','华贵铂金 IV','黄金一']);
  assert.deepEqual(standings.map(r=>r.rank),[1,2,3,4,5,6,6,8,9,10]);
  assert.deepEqual(unranked.map(r=>r.reason),['未识别段位','暂无段位']);
  assert.equal(tierValue('其他王者组'),null);
  assert.equal(tierValue('超凡大师 100胜点').points,100);
  assert.deepEqual(rankRows(['大师','超凡大师30点','大师10点'].map(tier=>({tier}))).standings.map(x=>x.rank),[1,1,1]);
});

test('identity reaches binding-aware MCP tools through the hidden _sender field',async t=>{
  const file = await tmp(t);
  const env = {...process.env,JCC_BINDINGS:file,JCC_PROFILE:file+'.profile',JCC_ZM_SESSION:file+'.missing'};
  delete env.JCC_ZM_COOKIE;
  const cli = async (...args) => JSON.parse((await promisify(execFile)(process.execPath,['query.mjs',...args],{env})).stdout);
  await assert.rejects(cli('bind','{"appId":"00123"}'),/本人发起/);
  await assert.rejects(cli('player','{"_sender":"12345"}'),/你还没有绑定/);
  assert.equal((await cli('leaderboard')).bound,0);
  assert.equal((await cli('bind','{"action":"show","_sender":"12345"}')).bound,null);
});
