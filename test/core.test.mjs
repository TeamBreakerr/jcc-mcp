import test from 'node:test';
import assert from 'node:assert/strict';
import {selectUser,player,summarize} from '../player.mjs';
import {current,parseMeta} from '../public.mjs';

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
  const replies=[{userList:[{userId:'B',appNum:'00123'}]},{}];
  let calls=0;
  await assert.rejects(player({appId:'00123'},'fixture',async()=>Response.json({data:replies[calls++]})),/未返回可见数据/);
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
    return Response.json({data:replies.shift()});
  });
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
