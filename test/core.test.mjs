import test,{beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {selectUser,rankRoles,player,summarize,freshSession,sessionCookie,defaultAppId} from '../player.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {current,parseMeta} from '../public.mjs';

// 每个用例从空的掌盟 ID 缓存开始，不受前一个用例的搜索结果影响。
beforeEach(()=>fs.rm(process.env.JCC_IDS,{force:true}));

test('only the configured mode and season may be selected',()=>{
  const config="var mode = '19'\nvar season = 'S20'\nvar channel = '11'\nvar id = 'Mode19_S20'\n'Mode19_S20':`https://example.invalid/${channel}/lineup_detail_total.json`,";
  const v={mode:'19',season:'S20',is_newest_version:1};
  assert.equal(current(config,[{...v,season:'S19'},v]).lineup,'https://example.invalid/11/lineup_detail_total.json');
  assert.throws(()=>current(config,[v,v]));
  assert.throws(()=>current(config,[{...v,is_newest_version:0}]));
});
test('missing DataJ content must not produce invented stats',()=>{
  assert.throws(()=>parseMeta('<h1>blocked</h1>'));
});
test('lookup never relies on result order, unverified ID, or fuzzy matches',()=>{
  const first={userId:'A',appNum:'123'}, second={userId:'B',appNum:'00123'};
  assert.equal(selectUser([first,second],'00123'),'B');
  for(const cases of [[first],[second,second],[],[{userId:'B'}]]) assert.throws(()=>selectUser(cases,'00123'));
});
test('no credential, no network',async()=>{
  await assert.rejects(player({appId:'00123'},'',()=>assert.fail()),/未启用/);
});
test('no visible game card stops the query',async()=>{
  const replies=[{userList:[{userId:'B',userAppNum:'00123'}]},{}];
  let calls=0;
  await assert.rejects(player({appId:'00123'},'fixture',async()=>Response.json({result:0,data:replies[calls++]})),/没有展示金铲铲名片/);
  assert.equal(calls,2);
});
test('private lookup returns only selected fields, not session, UUID or scene',async()=>{
  const replies=[{userList:[{userId:'private-id',appNum:'00123'}]},
    {jgCard:{intent:'example://test?scene=private-scene'}},{area_name:'测试区',tier:'大师'},
    {battle_list:[{set_name:'赛季',game_match_type_name:'排位',specific_user_battle:{ranking:1,piece_list:[{hero_name:'凯尔',star_num:2}]}}]}];
  const out=await player({appId:'00123'},'private-cookie',async(url,options)=>{
    assert.equal(new URL(url).origin,'https://mlol.qt.qq.com');
    assert.equal(options.redirect,'error');
    assert.equal(options.headers.cookie,'private-cookie');
    return Response.json({result:0,data:replies.shift()});
  },async()=>({}));
  assert.equal(out.returned,1);
  assert.equal(out.summary[0].firstPct,100);
  assert.doesNotMatch(JSON.stringify(out),/private-/);
});
test('reviews separate modes, skip invalid ranks and deduplicate duplicate units',()=>{
  const row={mode:'排位',season:'赛季',rank:1,units:[{name:'凯尔'},{name:'凯尔'}]};
  const [a,b]=summarize([row,{...row,rank:8},{...row,rank:null},{...row,mode:'匹配'}]);
  assert.equal(a.played,2);assert.equal(a.average,4.5);assert.equal(a.top4Pct,50);
  assert.equal(a.frequentUnits[0].games,2);assert.equal(b.played,1);
});
test('expired or hidden sessions report the reason instead of empty results',async()=>{
  await assert.rejects(player({appId:'00123'},'c',async()=>Response.json({result:1001,msg:'登录态失效'})),/重新扫码/);
  await assert.rejects(player({appId:'00123'},'c',async()=>Response.json({result:100,msg:'对方已隐藏'})),/对方已隐藏/);
});
test('session renews only lapsed tickets and keeps the file private',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'jcc-'));
  const file=path.join(dir,'s.json');
  const t0=Date.parse('2026-12-16T00:00:00Z');
  const s={openid:'o',access_token:'a',ct:'ct0',wt:'wt0',uin:'1',user_id:'u',refresh_ct_span:604800,refresh_wt_span:1800,logged_in_at:new Date(t0).toISOString()};
  await fs.writeFile(file,JSON.stringify(s));
  assert.equal((await freshSession(file,()=>assert.fail(),t0+60000)).wt,'wt0');
  const routes=[];
  const fresh=await freshSession(file,async(url,o)=>{
    routes.push(new URL(url).pathname);
    assert.match(o.headers.cookie,/tid=wt0;/);
    return Response.json({result:0,data:{wt:'wt1',refresh_wt_span:1800}});
  },t0+1500000);
  assert.deepEqual(routes,['/go/auth/get_web_ticket']);
  assert.equal(fresh.wt,'wt1');
  assert.equal(JSON.parse(await fs.readFile(file,'utf8')).wt,'wt1');
  assert.equal((await fs.stat(file)).mode & 0o777,0o600);
  await assert.rejects(freshSession(file,async()=>Response.json({result:1001}),t0+8*86400000),/重新扫码/);
  assert.equal(await freshSession(path.join(dir,'missing.json'),()=>assert.fail()),null);
  assert.match(sessionCookie(fresh),/^clientType=9; uin=o1; appid=100543809; acctype=qc; openid=o; access_token=a; userId=u; accountType=5; tid=wt1;$/);
  assert.equal(
    sessionCookie({channel:'wx',appid:'wx5a4a8ac0fd48303a',openid:'wxo',access_token:'',user_id:'u2',wt:'wt2',account_type:5}),
    'clientType=9; appid=wx5a4a8ac0fd48303a; acctype=wx; openid=wxo; access_token=wt2; userId=u2; accountType=5; tid=wt2;'
  );
  const wxFile=path.join(dir,'wx.json');
  const wxBase={channel:'wx',appid:'wx5a4a8ac0fd48303a',acctype:'wx',account_type:5,openid:'wxo',access_token:'at0',
    ct:'ct0',wt:'wt0',user_id:'u2',refresh_ct_span:604800,refresh_wt_span:1800,refresh_at_span:3600,
    logged_in_at:new Date(t0).toISOString(),ct_at:t0,wt_at:t0,at_at:t0};
  await fs.writeFile(wxFile,JSON.stringify(wxBase));
  const wxRoutes=[];
  const wxFresh=await freshSession(wxFile,async(url,o)=>{
    const p=new URL(url).pathname;
    wxRoutes.push(p);
    if(p==='/go/auth/get_web_ticket') return Response.json({result:0,data:{wt:'wt1',refresh_wt_span:1800}});
    if(p==='/go/auth/refresh_third_token') {
      assert.match(o.headers.cookie,/tid=wt1;/);
      assert.deepEqual(JSON.parse(o.body),{type:'wx',uuid:'u2',openid:'wxo'});
      return Response.json({result:0,data:{access_token:'at1',time_interval:3600}});
    }
    assert.fail('unexpected '+p);
  },t0+3000000);
  assert.deepEqual(wxRoutes,['/go/auth/get_web_ticket','/go/auth/refresh_third_token']);
  assert.equal(wxFresh.wt,'wt1');
  assert.equal(wxFresh.access_token,'at1');
});
test('battle pages follow the server cursor, stop at the limit and translate items',async()=>{
  const battle=(rank,id)=>({set_name:'赛季',game_match_type_name:'标准排位',end_time:1797274834,
    specific_user_battle:{ranking:rank,lp_delta:'+44',piece_list:[{hero_name:'洛克',star_num:3,equip_list:[{equip_id:id}]}]}});
  const replies=[{userList:[{userId:'u',userAppNum:'0918'}]},{jgCard:{intent:'qtpage://x?scene=s1'}},{nickname:'n'},
    {battle_list:[battle(1,2016),battle(3,9999)],next_baton:'b1'},{battle_list:[battle(8,2016),battle(2,2016)],next_baton:'b2'}];
  const bodies=[];
  const out=await player({appId:'0918',limit:3},'c',async(url,o)=>{
    if(o.body) bodies.push(JSON.parse(o.body));
    return Response.json({result:0,data:replies.shift()});
  },async()=>({2016:'班克斯的魔法帽'}));
  assert.equal(replies.length,0);
  assert.equal(bodies.at(-1).baton,'b1');
  assert.equal(bodies.at(-2).baton,undefined);
  assert.equal(out.returned,3);
  assert.deepEqual(out.rows.map(r=>r.rank),[1,3,8]);
  assert.deepEqual(out.rows[0].units[0].items,['班克斯的魔法帽']);
  assert.deepEqual(out.rows[1].units[0].items,['装备9999']);
  assert.equal(out.rows[0].lpDelta,'+44');
  assert.match(out.rows[0].start,/^2026\/12\/15 03:00:34$/);
});
test('hidden battle lists are reported, not counted as empty',async()=>{
  const replies=[{userList:[{userId:'u',userAppNum:'1'}]},{jgCard:{intent:'qtpage://x?scene=s'}},{},{is_hide_battle:1,battle_list:[]}];
  await assert.rejects(player({appId:'1'},'c',async()=>Response.json({result:0,data:replies.shift()}),async()=>({})),/隐藏/);
});
const ios={gameNickName:'TB',areaId:1,areaName:'IOS时空裂痕',intent:'qtpage://jgame/battle?scene=a'};
const other={gameNickName:'TB',areaId:32,areaName:'IOS强袭炮手',intent:'qtpage://jgame/battle?scene=b'};
const fake=replies=>{
  const urls=[];
  const transport=async(url,o)=>{ urls.push({url:new URL(url),body:o.body&&JSON.parse(o.body)}); return Response.json({result:0,data:replies.shift()}); };
  return {urls,transport};
};
test('candidates rank by area first, then by how exactly the nickname matches',()=>{
  const first=(cards,name,area)=>rankRoles(cards,name,area)[0].c;
  assert.equal(first([other,ios],'TB','时空裂痕'),ios);
  assert.equal(first([other,ios],'TB','ios 时空裂痕'),ios);
  assert.equal(first([other,ios],'TB','32'),other);
  assert.equal(first([other,ios],'TB'),other);
  assert.equal(rankRoles([other,ios],'TB','IOS').length,2);
  // 指定大区没有时不报错，仍返回其他大区的同名角色，排在后面。
  assert.deepEqual(rankRoles([other],'TB','时空裂痕').map(x=>[x.c,x.inArea]),[[other,false]]);
  const lower={...ios,gameNickName:'tb'}, app={...ios,gameNickName:'游戏名',_userName:'TB'};
  assert.deepEqual(rankRoles([app,lower,other],'TB').map(x=>x.q),[3,2,1]);
  assert.throws(()=>rankRoles([{...ios,gameNickName:'TB2'}],'TB'),/没有找到.*完整昵称/);
  assert.throws(()=>rankRoles([{gameNickName:'主名片角色',areaName:'IOS屠龙勇士',_userDesc:'金铲铲昵称：旧名字'}],'旧名字'),/主名片.*主名片角色/);
});
test('player arguments pick exactly one lookup and nickname works without an area',async()=>{
  await assert.rejects(player({area:'x'},'c',()=>assert.fail()),/只提供一种/);
  await assert.rejects(player({appId:'1',nickname:'TB',area:'x'},'c',()=>assert.fail()),/只提供一种/);
  // 先用通用搜索；它已经找到同名角色就不再搜游戏昵称索引。两个同名时按段位挑。
  const {urls,transport}=fake([
    {userList:[{userId:'u1'},{userId:'u2',userName:'TB'}]},{jgCard:other},{jgCard:ios},
    {nickname:'TB',area_name:'IOS强袭炮手',tier:'暂无段位'},{nickname:'TB',area_name:'IOS时空裂痕',tier:'璀璨钻石IV'},
    {battle_list:[{specific_user_battle:{ranking:2,piece_list:[]}}]}]);
  const out=await player({nickname:'TB'},'c',transport,async()=>({}));
  assert.equal(urls[0].url.searchParams.get('gameId'),null);
  assert.equal(urls[0].url.searchParams.get('keyWord'),'TB');
  assert.equal(urls.filter(u=>u.url.pathname.includes('search')).length,1);
  assert.equal(urls.at(-1).body.scene,'a');
  assert.equal(urls.length,6);
  assert.equal(out.matchedBy,'昵称');
  assert.equal(out.region,'IOS时空裂痕');
  assert.deepEqual(out.otherMatches,[{nickname:'TB',region:'IOS强袭炮手',tier:'暂无段位'}]);
  assert.match(out.note,/同名角色共 2 个/);
  // 通用搜索没找到同名角色时，再搜游戏昵称索引。
  await fs.rm(process.env.JCC_IDS,{force:true});
  const second=fake([{userList:[]},{userList:[{userId:'u1'}]},{jgCard:other},
    {nickname:'TB',area_name:'IOS强袭炮手'},{battle_list:[{specific_user_battle:{ranking:2,piece_list:[]}}]}]);
  assert.equal((await player({nickname:'TB'},'c',second.transport,async()=>({}))).region,'IOS强袭炮手');
  assert.equal(second.urls[1].url.searchParams.get('gameId'),'jgame');
});
test('an area narrows the pick, and a missing area falls back with a label instead of an error',async()=>{
  const inArea=fake([{userList:[{userId:'u1'},{userId:'u2'}]},{jgCard:other},{jgCard:ios},
    {nickname:'TB',area_name:'IOS时空裂痕'},{battle_list:[{specific_user_battle:{ranking:2,piece_list:[]}}]}]);
  const out=await player({nickname:'TB',area:'时空裂痕'},'c',inArea.transport,async()=>({}));
  assert.equal(inArea.urls[3].body.scene,'a');
  assert.equal(out.matchedBy,'大区加昵称');
  assert.deepEqual(out.otherMatches,[{nickname:'TB',region:'IOS强袭炮手'}]);
  await fs.rm(process.env.JCC_IDS,{force:true});
  // 指定大区里没有：通用搜索只找到别的大区，再搜一次游戏昵称索引，仍没有就改选别的大区。
  const elsewhere=fake([{userList:[{userId:'u1'}]},{jgCard:other},{userList:[]},
    {nickname:'TB',area_name:'IOS强袭炮手'},{battle_list:[{specific_user_battle:{ranking:5,piece_list:[]}}]}]);
  const moved=await player({nickname:'TB',area:'时空裂痕'},'c',elsewhere.transport,async()=>({}));
  assert.equal(moved.region,'IOS强袭炮手');
  assert.match(moved.matchedBy,/「时空裂痕」没有同名角色/);
  await fs.rm(process.env.JCC_IDS,{force:true});
  // 也能用掌盟/微信昵称找到游戏昵称不同的角色。
  const app=fake([{userList:[{userId:'u3',userName:'微信名'}]},
    {jgCard:{gameNickName:'游戏名',areaId:34,areaName:'IOS屠龙勇士',intent:'qtpage://jgame/battle?scene=s3'}},{userList:[]},
    {nickname:'游戏名',area_name:'IOS屠龙勇士'},{battle_list:[{specific_user_battle:{ranking:2,piece_list:[]}}]}]);
  const appOut=await player({nickname:'微信名',area:'屠龙勇士'},'c',app.transport,async()=>({}));
  assert.equal(appOut.matchedBy,'大区加掌盟/微信昵称');
  assert.equal(appOut.nickname,'游戏名');
});
test('a nickname found once is reused for 7 days without searching, and a renamed role is searched again',async()=>{
  const route=table=>{
    const paths=[];
    return {paths,transport:async(url,o)=>{
      const u=new URL(url); paths.push(u.pathname);
      const r=table[u.pathname]; return Response.json({result:0,data:typeof r==='function'?r(o.body&&JSON.parse(o.body)):r});
    }};
  };
  let name='TB';
  const table={'/go/customize_search/search_type_keyword':{userList:[{userId:'u1',userAppNum:'0009'}]},
    '/go/mine/card/get_list':()=>({jgCard:{...ios,gameNickName:name}}),
    '/go/jgame/get_basic_info':()=>({nickname:name,area_name:'IOS时空裂痕',tier:'钻石I'}),
    '/go/jgame/get_battle_list':{battle_list:[{specific_user_battle:{ranking:1,piece_list:[]}}]}};
  const first=route(table);
  await player({nickname:'tb'},'c',first.transport,async()=>({}));
  assert.equal(first.paths.filter(p=>p.includes('search')).length,1);
  const again=route(table);
  const out=await player({nickname:'tb'},'c',again.transport,async()=>({}));
  assert.ok(!again.paths.some(p=>p.includes('search')));
  assert.equal(out.region,'IOS时空裂痕');
  // 按掌盟 ID 查同一个号也不用再搜索。
  const byId=route(table);
  await player({appId:'0009'},'c',byId.transport,async()=>({}));
  assert.ok(!byId.paths.some(p=>p.includes('search')));
  name='改名了';
  const renamed=route({...table,'/go/customize_search/search_type_keyword':{userList:[]}});
  await assert.rejects(player({nickname:'tb'},'c',renamed.transport,async()=>({})),/没有找到昵称为「tb」/);
  assert.ok(renamed.paths.some(p=>p.includes('search')));
});
test('a rate-limited search cools down for 10 minutes without hitting 掌盟 again, per kind of search',async()=>{
  const limited={result:0,err_msg:'search limit',msg:'操作太频繁，请稍后再试'};
  let calls=0;
  const once=async()=>{ calls++; return Response.json(limited); };
  await assert.rejects(player({appId:'0001'},'c',once),e=>e.code==='limited' && /约 10 分钟后再试/.test(e.message));
  assert.equal(calls,1);
  await assert.rejects(player({appId:'0002'},'c',once),/约 10 分钟后再试/);
  assert.equal(calls,1);
  // 通用搜索在冷却，按游戏的昵称搜索照常可用。
  const {urls,transport}=fake([{userList:[{userId:'u1'}]},{jgCard:other},
    {nickname:'TB',area_name:'IOS强袭炮手'},{battle_list:[{specific_user_battle:{ranking:2,piece_list:[]}}]}]);
  const out=await player({nickname:'TB'},'c',transport,async()=>({}));
  assert.equal(out.region,'IOS强袭炮手');
  assert.equal(urls[0].url.searchParams.get('gameId'),'jgame');
  const cache=JSON.parse(await fs.readFile(process.env.JCC_IDS,'utf8'));
  assert.ok(cache.limits.all>Date.now() && cache.limits.all<=Date.now()+10*60000);
});
test('a found role with no games says so instead of a generic failure',async()=>{
  const replies=[{userList:[{userId:'u',userAppNum:'1'}]},{jgCard:{intent:'qtpage://jgame/battle?scene=s'}},
    {nickname:'TB',area_name:'IOS强袭炮手'},{battle_list:[],is_hide_battle:0}];
  await assert.rejects(player({appId:'1'},'c',async()=>Response.json({result:0,data:replies.shift()}),async()=>({})),/已找到 IOS强袭炮手「TB」.*没有返回近期金铲铲对局/);
});
test('an empty query uses the registered default account and keeps leading zeros',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'jcc-'));
  const file=path.join(dir,'profile.json');
  await assert.rejects(defaultAppId(file),/还没有登记默认账号/);
  await fs.writeFile(file,JSON.stringify({defaultAppId:'00123'}));
  assert.equal(await defaultAppId(file),'00123');
  await fs.writeFile(file,JSON.stringify({defaultAppId:'12a'}));
  await assert.rejects(defaultAppId(file),/格式不对/);
  await fs.writeFile(file,JSON.stringify({defaultAppId:'00123'}));
  const saved=process.env.JCC_PROFILE;
  process.env.JCC_PROFILE=file;
  try {
    const replies=[{userList:[{userId:'u',userAppNum:'00123'}]},{jgCard:{intent:'qtpage://jgame/battle?scene=s'}},{nickname:'n'},
      {battle_list:[{specific_user_battle:{ranking:1,piece_list:[]}}]}];
    let searched;
    const out=await player({},'c',async url=>{
      searched??=new URL(url).searchParams.get('keyWord');
      return Response.json({result:0,data:replies.shift()});
    },async()=>({}));
    assert.equal(searched,'00123');
    assert.equal(out.matchedBy,'默认账号（本人）');
  } finally {
    if (saved===undefined) delete process.env.JCC_PROFILE; else process.env.JCC_PROFILE=saved;
  }
});

test('an appId is searched once, then its 掌盟 user ID comes from the local cache',async()=>{
  const replies=()=>({'/go/customize_search/search_type_keyword':{userList:[{userId:'u7',userAppNum:'0077'}]},
    '/go/mine/card/get_list':{jgCard:{intent:'qtpage://jgame/battle?scene=s'}},'/go/jgame/get_basic_info':{nickname:'n'},
    '/go/jgame/get_battle_list':{battle_list:[{specific_user_battle:{ranking:1,piece_list:[]}}]}});
  const run=async()=>{
    const paths=[], table=replies();
    await player({appId:'0077'},'c',async url=>{ const p=new URL(url).pathname; paths.push(p); return Response.json({result:0,data:table[p]}); },async()=>({}));
    return paths;
  };
  assert.ok((await run()).some(p=>p.includes('search')));
  assert.ok(!(await run()).some(p=>p.includes('search')));
  assert.equal((await fs.stat(process.env.JCC_IDS)).mode&0o777,0o600);
});
test('the old flat ID cache keeps working after the upgrade',async()=>{
  await fs.writeFile(process.env.JCC_IDS,JSON.stringify({'0042':'u42'}));
  const paths=[];
  const table={'/go/mine/card/get_list':{jgCard:{intent:'qtpage://jgame/battle?scene=s'}},'/go/jgame/get_basic_info':{nickname:'n'},
    '/go/jgame/get_battle_list':{battle_list:[{specific_user_battle:{ranking:1,piece_list:[]}}]}};
  await player({appId:'0042'},'c',async(url,o)=>{ const p=new URL(url).pathname; paths.push(p); if(p.endsWith('get_list')) assert.equal(JSON.parse(o.body).uuid,'u42'); return Response.json({result:0,data:table[p]}); },async()=>({}));
  assert.ok(!paths.some(p=>p.includes('search')));
});
