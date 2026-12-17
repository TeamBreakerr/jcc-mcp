import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {editFriends,readFriends,tierValue,rankRows,leaderboard} from '../friends.mjs';
import {playerStanding} from '../player.mjs';
import {snapshot} from '../snapshot.mjs';

async function fixture(t) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'jcc-friends-test-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const profile=path.join(dir,'profile.json'),file=path.join(dir,'friends.json');
  await fs.writeFile(profile,JSON.stringify({defaultAppId:'00123'}));
  return {file,profile};
}

test('roster preserves leading zeros, edits aliases, and leaves profile untouched',async t=>{
  const {file,profile}=await fixture(t);
  assert.deepEqual(await readFriends(file),[]);
  const first={appId:'00123',alias:'甲'},second={nickname:'玩家乙',area:'时空裂痕'};
  await editFriends('add',[first,second,first],file);
  assert.equal((await fs.stat(file)).mode&0o777,0o600);
  assert.deepEqual(await readFriends(file),[first,second]);
  await editFriends('add',[{...first,alias:'新备注'}],file);
  assert.equal((await readFriends(file))[0].alias,'新备注');
  await editFriends('remove',[{appId:'00123'}],file);
  assert.deepEqual(await readFriends(file),[second]);
  assert.equal(JSON.parse(await fs.readFile(profile)).defaultAppId,'00123');
});

test('invalid, mixed or corrupt input cannot partially overwrite the local list',async t=>{
  const {file}=await fixture(t);
  await editFriends('add',[{appId:'01'}],file);
  for (const bad of [{appId:123},{nickname:''},{appId:'2',area:'区'},{appId:'1',cookie:'secret'},{}]) {
    await assert.rejects(editFriends('add',[{appId:'02'},bad],file),/第 2 项无效/);
    assert.deepEqual(await readFriends(file),[{appId:'01'}]);
  }
  await fs.writeFile(file,'bad-json');
  await assert.rejects(editFriends('add',[{appId:'03'}],file),/JSON/);
  assert.equal(await fs.readFile(file,'utf8'),'bad-json');
});

test('read-only MCP lists a temporary roster without logging in, never silently falls back to self',async t=>{
  const {file,profile}=await fixture(t);
  await editFriends('add',[{appId:'0099'}],file);
  const env={...process.env,JCC_PROFILE:profile,JCC_FRIENDS:file,JCC_ZM_SESSION:file+'.missing'};
  delete env.JCC_ZM_COOKIE;
  async function cli(...args) {
    const result=await promisify(execFile)(process.execPath,['query.mjs',...args],{env});
    return JSON.parse(result.stdout);
  }
  assert.equal((await cli('friends')).members[0].appId,'0099');
  assert.equal((await cli('leaderboard','{"members":[],"includeSelf":false}')).standings.length,0);
  await assert.rejects(cli('leaderboard'),/未启用/);
  await assert.rejects(cli('leaderboard','{"members":[{"appId":99}]}'),/Invalid/);
});

test('tier sorting handles Chinese and Roman division numerals, points and ties',()=>{
  const tiers=['黄金一','华贵铂金 IV','流光翡翠Ⅱ','璀璨钻石 Ⅳ','钻石4','钻石I','超凡大师 30胜点','大师100LP','宗师','最强王者','未知',''];
  const {standings,unranked}=rankRows(tiers.map(tier=>({tier})));
  assert.deepEqual(standings.map(r=>r.tier),['最强王者','宗师','大师100LP','超凡大师 30胜点','钻石I','璀璨钻石 Ⅳ','钻石4','流光翡翠Ⅱ','华贵铂金 IV','黄金一']);
  assert.deepEqual(standings.map(r=>r.rank),[1,2,3,4,5,6,6,8,9,10]);
  assert.deepEqual(unranked.map(r=>r.reason),['未识别段位','暂无段位']);
  assert.equal(tierValue('其他王者组'),null);
  assert.equal(tierValue('超凡大师 100胜点').points,100);
  assert.equal(tierValue('钻石4 50胜点').points,50);
  assert.deepEqual(rankRows(['大师','超凡大师30点','大师10点'].map(tier=>({tier}))).standings.map(x=>x.rank),[1,1,1]);
});

test('self is compared only with visible distinct characters, without exposing failed lookup details',async t=>{
  const {profile}=await fixture(t);
  const old=process.env.JCC_PROFILE;
  process.env.JCC_PROFILE=profile;
  t.after(()=>{ if(old===undefined) delete process.env.JCC_PROFILE; else process.env.JCC_PROFILE=old; });
  const calls=[];
  const lookup=async ({appId,nickname,limit})=>{
    calls.push(appId??nickname);
    assert.equal(limit,20);
    if (appId==='006') throw Object.assign(Error('private-id'),{code:'hidden'});
    if (appId==='007') throw Error('private-id');
    return {nickname:appId==='005'?'甲':'乙',region:'IOS一区',tier:appId==='005'?'王者':'黄金II'};
  };
  const me=await leaderboard({members:[]},lookup);
  assert.equal(me.selfRank,null);
  assert.equal(me.standings[0].rank,undefined);
  calls.length=0;
  const result=await leaderboard({members:[{appId:'00123'},{appId:'005',alias:'第一位'},{appId:'005'},
    {nickname:'乙',area:'一区'},{appId:'006'},{appId:'007'}]},lookup);
  assert.equal(result.selfRank,2);
  assert.equal(result.rankedFriends,1);
  assert.equal(result.standings[0].alias,'第一位');
  assert.equal(result.duplicates,3);
  assert.deepEqual(calls,['00123','005','乙','006','007']);
  assert.deepEqual(result.unavailable.map(r=>r.reason),['已隐藏战绩','查询失败或资料不可见']);
  assert.doesNotMatch(JSON.stringify(result),/private-id|00123/);
});

test('expired login stops remaining lookups',async()=>{
  let count=0;
  await assert.rejects(leaderboard({includeSelf:false,members:[{appId:'1'},{appId:'2'}]},async()=>{
    count++; throw Object.assign(Error('重新扫码'),{code:'session'});
  }),/重新扫码/);
  assert.equal(count,1);
});

function responseQueue(pages) {
  const result=[{userList:[{userId:'x',userAppNum:'001'}]},{jgCard:{intent:'x://card?scene=test'}},
    {area_name:'IOS一区',nickname:'甲',tier:'黄金IV'},...pages];
  return async()=>Response.json({result:0,data:result.shift()});
}
test('summary reads only standard ranked placements and separates seasons; hidden players stay out',async()=>{
  const row=(season,mode,ranking)=>({set_name:season,game_match_type_name:mode,specific_user_battle:{ranking,piece_list:[{hero_name:'private-unit'}]}});
  const result=await playerStanding({appId:'001'},'mock',responseQueue([{battle_list:[
    row('新','标准排位',1),row('新','双人排位',2),row('新','标准排位',7),row('旧','标准排位',3)
  ]}]));
  assert.deepEqual(result.ranked,[{season:'新',played:2,average:4,firstPct:50,top4Pct:50},{season:'旧',played:1,average:3,firstPct:0,top4Pct:100}]);
  assert.doesNotMatch(JSON.stringify(result),/private-unit|scene|cookie/);
  assert.equal((await playerStanding({appId:'001'},'mock',responseQueue([{battle_list:[]}]))).tier,'黄金IV');
  await assert.rejects(playerStanding({appId:'001'},'mock',responseQueue([{is_hide_battle:1,battle_list:[]}])),{code:'hidden'});
});

test('local screenshot row extraction deduplicates overlap, flags uncertain Roman digits, skips conflicting names',()=>{
  const cells=(y,...texts)=>texts.map((text,x)=>({x,y,height:0.04,text,confidence:1}));
  const rows=[...cells(0.1,'名次','昵称','段位'),...cells(.2,'1','甲','钻石Ⅳ'),...cells(.3,'2','乙','流光翡翠｜'),
    ...cells(.4,'3','丙','黄金 11'),...cells(.5,'4','丁','黄金'),...cells(.6,'5','戊','黄金 I')];
  const r=snapshot([rows.reverse(),[...cells(.1,'3','丙','黄金 II'),...cells(.3,'5','戊','白银 I')]]);
  assert.equal(r.duplicates,1);
  assert.deepEqual(r.standings.map(x=>x.tier),['钻石IV','流光翡翠I','黄金II']);
  assert.equal(r.review.length,3);
  assert.equal(r.standings.filter(x=>x.verify).length,2);
  assert.equal(snapshot([[...cells(.2,'甲','乙','黄金 I')]]).standings.length,0);
});
