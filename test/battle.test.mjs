import test from 'node:test';
import assert from 'node:assert/strict';
import {battle} from '../battle.mjs';

const chart = (x,hp,gold,pop) => ({x_label_values:x,values_left:[{title:'血量',dataArray:hp},{title:'金钱',dataArray:gold}],
  values_right:[{title:'人口',dataArray:pop}]});
const detail = {battle_id:'77', end_time:1797386581, duration:600, game_match_type_name:'标准排位', set_name:'测试赛季',
  specific_user_battle:{nickname:'甲', ranking:2},
  member_battle_list:[
    {nickname:'乙', ranking:1, full_rank_title:'大师', statistical_data:{survival_round:'5-1'}, hex_buff_list:[{name:'符文乙'}],
      buff_list:[{name:'2法师'}], piece_list:[{picture:'h/s_head_b.png',hero_name:'英雄B',star_num:3,equip_list:[{equip_id:1}]}],
      charts:chart(['2-1'],[100],[10],[40])},
    {nickname:'甲', ranking:2, full_rank_title:'钻石I', piece_list_price:30, head_icon:'https://private.example/icon',
      statistical_data:{survival_round:'4-6',win_round:'3/5',max_con_win:2,most_valuable_hero_name:'英雄A',
        most_valuable_hero_kill:3,most_valuable_hero_death:1,most_valuable_hero_assist:0},
      hex_buff_list:[{name:'符文甲',desc:'效果'}], buff_list:[{name:'3斗士'}],
      piece_list:[{picture:'h/s_head_a.png',hero_name:'英雄A',star_num:2,equip_list:[{equip_id:1},{equip_id:2}]}],
      charts:chart(['1-2','2-1','2-2'],[100,100,92],[2,10,4],[10,30,40]),
      stages:[{round_list:[{round:'2-1',is_win:1,hp_change:0},{round:'2-2',is_win:0,hp_change:-8}]}],
      reviews:[
        {number:'2-1', discs_top_info:{nick_name:'乙',piece_map:{}},
          discs_bottom_info:{nick_name:'甲',is_win:1,piece_map:{1:{picture:'h/s_head_a.png',star_num:1,equip_list:[{equip_id:1}]}},
            menu:{tab_left:{list:[{picture:'h/s_head_a.png',value:'900'},{picture:'h/s_head_z.png',value:'0'}]}}}},
        {number:'2-2', discs_bottom_info:{nick_name:'乙',piece_map:{}},
          discs_top_info:{nick_name:'甲',piece_map:{1:{picture:'h/s_head_a.png',star_num:2,equip_list:[{equip_id:1},{equip_id:2}]},
            2:{picture:'h/s_head_c.png',star_num:1,equip_list:[{equip_id:1}]}}}}
      ]}
  ]};
function fake(withList=true) {
  const calls = [];
  const replies = {
    '/go/customize_search/search_type_keyword':{userList:[{userId:'private-user',userAppNum:'1'}]},
    '/go/mine/card/get_list':{jgCard:{intent:'qtpage://jgame/battle?scene=private-scene'}},
    '/go/jgame/get_basic_info':{nickname:'甲',area_name:'IOS一区',tier:'钻石I'},
    '/go/jgame/get_battle_list':{battle_list:withList ? [{battle_id:'77',specific_user_battle:{lp_delta:'+10'}}] : [],next_baton:''},
    '/go/jgame/get_battle_detail':detail
  };
  const transport = async (url,o) => {
    const route = new URL(url).pathname;
    calls.push({route, body:o.body && JSON.parse(o.body)});
    return Response.json({result:0,data:replies[route]});
  };
  return {calls, transport};
}
const items = async () => ({1:'暴风大剑',2:'反曲之弓'});

test('a single game becomes per-round rows, an item timeline and the other players, without identifiers',async()=>{
  const {calls,transport} = fake();
  const out = await battle({appId:'1'},'c',transport,items);
  assert.deepEqual(calls.at(-1),{route:'/go/jgame/get_battle_detail',body:{scene:'private-scene',battle_id:'77'}});
  assert.equal(out.player.nickname,'甲');
  assert.equal(out.player.lpDelta,'+10');
  assert.equal(out.player.mvp,'英雄A 3/1/0');
  assert.deepEqual(out.player.augments,['符文甲：效果']);
  assert.equal(out.player.board,'英雄A2★[暴风大剑,反曲之弓]');
  assert.deepEqual(out.rounds[0],{round:'1-2',hp:100,gold:2,pop:1});
  assert.deepEqual(out.rounds[1],{round:'2-1',hp:100,gold:10,pop:3,result:'胜',opponent:'乙',board:'英雄A1★[暴风大剑]',topDamage:'英雄A 900'});
  assert.equal(out.rounds[2].result,'负');
  assert.equal(out.rounds[2].hpChange,-8);
  assert.equal(out.rounds[2].board,'英雄A2★[暴风大剑,反曲之弓] c1★[暴风大剑]');
  // 同名装备第二件上场也记一次。
  assert.deepEqual(out.itemTimeline,[{round:'2-1',item:'暴风大剑',hero:'英雄A'},{round:'2-2',item:'反曲之弓',hero:'英雄A'},
    {round:'2-2',item:'暴风大剑',hero:'c'}]);
  assert.deepEqual(out.others.map(o=>[o.rank,o.nickname,o.board,o.curve.gold,o.curve.pop]),[[1,'乙','英雄B3★[暴风大剑]','10','4']]);
  assert.doesNotMatch(JSON.stringify(out),/private-|qtpage|example/);
});
test('game picks the n-th recent game, battleId skips the list, and a short list says how many games exist',async()=>{
  const direct = fake();
  await battle({appId:'1',battleId:'77'},'c',direct.transport,items);
  assert.ok(!direct.calls.some(c=>c.route==='/go/jgame/get_battle_list'));
  await assert.rejects(battle({appId:'1',game:2},'c',fake().transport,items),/只返回了最近 1 局/);
  await assert.rejects(battle({appId:'1'},'c',fake(false).transport,items),/没有返回近期金铲铲对局/);
});
