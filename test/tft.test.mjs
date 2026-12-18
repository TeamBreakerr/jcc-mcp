import test from 'node:test';
import assert from 'node:assert/strict';
import {player} from '../player.mjs';
import {battle} from '../battle.mjs';
import {fightLink,tftSlot} from '../simlink.mjs';

// 掌盟云顶之弈接口的形状：名片 tftCard，列表 exploit_list，详情 member_exploit_list；对手棋盘是对手视角旋转 180°。
const chess = {version:'16.24',season:'2026.S19',data:[
  {chessId:'1',name:'da_jax19.png',displayName:'贾克斯',hero_EN_name:'DA_Jax19'},
  {chessId:'2',name:'da_vi19.png',displayName:'蔚',hero_EN_name:'DA_Vi19'}]};
const equip = {version:'16.24',season:'2026.S19',data:[
  {equipId:'93722',TFTID:'93722',name:'饮血剑',englishName:'DA_Bloodthirster',imagePath:'https://x/equip/da_bloodthirster.png'},
  {equipId:'93848',TFTID:'93848',name:'天才纹章',englishName:'DA_Prodigy19_Emblem',imagePath:'https://x/equip/da_prodigy19_emblem.png'}]};
function stubPublic(t) {
  const real = globalThis.fetch;
  globalThis.fetch = async url => {
    if (String(url).endsWith('/tft/js/chess.js')) return new Response(JSON.stringify(chess));
    if (String(url).endsWith('/tft/js/equip.js')) return new Response(JSON.stringify(equip));
    throw Error('unexpected network '+url);
  };
  t.after(() => { globalThis.fetch = real; });
}
const piece = (slug, star, equips=[]) => ({picture:`champions/da_${slug}19.png`, star_num:star,
  equip_list:equips.map(([equip_id,img]) => ({equip_id, picture:`equip/${img}.png`}))});
const detail = {exploit_id:9137, end_time:1797514155, duration:2169, game_match_type_name:'排位赛', set_name:'棱彩音乐盛典',
  specific_user_exploit:{nickname:'甲#1',ranking:1},
  member_exploit_list:[
    {nickname:'甲#1', ranking:1, game_rank_list:[{full_rank_title:'流光翡翠I',league_points:35}],
      statistical_data:{survival_round:'2-2',level:9,remaining_gold_coins:'25',damage_to_players:0},
      buff_list:[{name:'6护卫'}],
      piece_list:[{hero_name:'贾克斯',picture:'https://x/champions/da_jax19.png',star_num:3,equip_list:[93722],
        equips:[{equip_id:93722,equip_name:'饮血剑',equip_img:'https://x/equip/da_bloodthirster.png'}]}],
      reviews:[
        {number:'2-1', discs_bottom_info:{nick_name:'甲#1',is_win:0,blood:'96',money:'10',lost_blood:4,
          piece_map:{1:piece('jax',1,[[93722,'da_bloodthirster']])}},
          discs_top_info:{nick_name:'乙#2',piece_map:{28:piece('vi',2,[[93848,'da_prodigy19_emblem']])}}},
        {number:'2-2', discs_bottom_info:{nick_name:'甲#1',is_win:1,blood:'96',money:'20',piece_map:{1:piece('jax',2),22:piece('vi',1)}},
          discs_top_info:{nick_name:'乙#2',piece_map:{22:piece('vi',2)}}}]},
    {nickname:'乙#2', ranking:2, game_rank_list:[], statistical_data:{}, buff_list:[], piece_list:[], reviews:[]}]};
const replies = (list) => ({
  '/go/customize_search/search_type_keyword':{userList:[{userId:'u',userAppNum:'1'}]},
  '/go/mine/card/get_list':{jgCard:{intent:'qtpage://jgame/battle?scene=j'},tftCard:{intent:'qtpage://tft/battle?scene=t'}},
  '/go/exploit/get_basic_info':{nickname:'甲#1',area_name:'黑色玫瑰 电信',tier:'流光翡翠I'},
  '/go/exploit/get_battle_list':list,
  '/go/exploit/get_battle_detail':detail});
const fake = table => {
  const calls = [];
  return {calls, transport:async (url,o) => {
    if (String(url).endsWith('set19_schema.json')) return Response.json(table.schema);
    const p = new URL(url).pathname; calls.push({p, body:o?.body && JSON.parse(o.body)});
    return Response.json({result:0,data:table[p]});
  }};
};

test('TFT records use the tftCard scene, translate items and keep the real end time',async t=>{
  stubPublic(t);
  const list = {exploit_list:[{exploit_id:9137,end_time:1797516324,game_match_type_name:'排位赛',set_name:'棱彩音乐盛典',
    specific_user_exploit:{ranking:1,piece_list:[{hero_name:'贾克斯',star_num:3,equip_list:[93722],
      equips:[{equip_id:93722,equip_name:'饮血剑'}]}]}}]};
  const {calls,transport} = fake(replies(list));
  const out = await player({appId:'1',kind:'tft'},'c',transport);
  assert.equal(out.game,'云顶之弈');
  assert.equal(calls.find(c=>c.p==='/go/exploit/get_battle_list').body.scene,'t');
  assert.deepEqual(out.rows[0].units,[{name:'贾克斯',stars:3,items:['饮血剑']}]);
  assert.equal(out.rows[0].end,'2026/12/17 22:05:24');
  assert.equal(out.summary[0].mode,'排位赛');
  // 云顶之弈没有对局时整个列表字段都不返回
  await assert.rejects(player({appId:'1',kind:'tft'},'c',fake(replies({is_hide_battle:0})).transport),/没有返回近期云顶之弈对局/);
  const noCard = fake({...replies(list),'/go/mine/card/get_list':{jgCard:{intent:'qtpage://jgame/battle?scene=j'}}});
  await assert.rejects(player({appId:'1',kind:'tft'},'c',noCard.transport),e=>e.code==='nocard' && /没有展示云顶之弈名片/.test(e.message));
});

test('TFT review rebuilds hp and gold from fights, names pieces and leaves out missing data',async t=>{
  stubPublic(t);
  const {calls,transport} = fake(replies({exploit_list:[{exploit_id:9137}]}));
  const out = await battle({appId:'1',kind:'tft'},'c',transport);
  assert.deepEqual(calls.find(c=>c.p==='/go/exploit/get_battle_detail').body,{scene:'t',exploit_id:'9137'});
  assert.equal(out.game.title,'云顶之弈');
  assert.equal(out.game.end,'2026/12/17 22:05:24');
  assert.equal(out.player.tier,'流光翡翠I 35胜点');
  assert.equal(out.player.level,9);
  assert.equal(out.player.augments,undefined);
  assert.equal(out.player.damageToPlayers,undefined);
  assert.deepEqual(out.rounds.map(r=>[r.round,r.hp,r.gold,r.result,r.hpChange,r.pop]),[['2-1',96,10,'负',-4,undefined],['2-2',96,20,'胜',undefined,undefined]]);
  assert.equal(out.rounds[1].board,'贾克斯2★ 蔚1★');
  assert.deepEqual(out.itemTimeline,[{round:'2-1',item:'饮血剑',hero:'贾克斯'}]);
  assert.match(out.note,/没有走势图、人口和强化符文/);
});

test('TFT export rotates the opponent back to their own view and maps emblems by trait',async t=>{
  stubPublic(t);
  assert.equal(tftSlot(1,false),0);   // 我方 1 号格 → A1
  assert.equal(tftSlot(28,true),0);   // 对手一侧 28 号格旋转回来 → 对手的 A1
  assert.equal(tftSlot(22,true),6);
  assert.equal(tftSlot(29,false),-1);
  const schema = {champions:[{id:3,api_name:'DA_Jax19',name:'Jax'},{id:4,api_name:'DA_Vi19',name:'Vi'}],
    items:[{id:20,api_name:'DA_Bloodthirster',name:'Bloodthirster'},{id:21,api_name:'TFT_Emblem_CHANGEME',name:'Prodigy Emblem',kind:'emblem',grants_trait:34}],
    augments:[], traits:[{id:34,api_name:'DA_Prodigy19',name:'Prodigy'}]};
  const {transport} = fake({...replies({exploit_list:[{exploit_id:9137}]}),schema});
  const out = await fightLink({appId:'1',kind:'tft',round:'2-1'},'c',transport);
  assert.equal(out.realResult,'负');
  assert.deepEqual(out.me.board,['A1 贾克斯1★[饮血剑]']);
  assert.deepEqual(out.opponent_board.board,['A1 蔚2★[天才纹章]']);
  assert.equal(out.names['天才纹章'],'Prodigy Emblem');
  assert.equal(out.skipped,undefined);
  assert.match(out.note,/没有强化符文/);
  const last = await fightLink({appId:'1',kind:'tft'},'c',transport);
  assert.equal(last.round,'2-2');
  assert.equal(last.me.level,9);   // 最后一场用结算时的等级
});
