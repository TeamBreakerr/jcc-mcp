import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fightLink,encodeFight,slotOf,augmentsBy} from '../simlink.mjs';

// 与 Fight Lab 的 src/lib/share.ts 中 decodeFight 相同的读法，用来核对链接能被模拟器读回。
function decode(link) {
  const bytes = Buffer.from(new URLSearchParams(new URL(link).hash.slice(1)).get('f'), 'base64url');
  let at = 0;
  const varint = () => { let r = 0, scale = 1; for (;;) { const b = bytes[at++]; r += (b & 0x7f) * scale; if (b < 0x80) return r; scale *= 128; } };
  const text = () => { const n = varint(); const s = bytes.subarray(at, at + n).toString('utf8'); at += n; return s; };
  const board = () => {
    const level = varint(), units = [];
    for (let n = varint(); n--;) {
      const champion_id = varint(), packed = varint(), items = [];
      for (let k = varint(); k--;) items.push(varint());
      units.push({champion_id, slot:Math.floor(packed/4), star:packed % 4 + 1, items});
    }
    const augments = []; for (let n = varint(); n--;) augments.push(varint());
    const summons = []; for (let n = varint(); n--;) summons.push({trait_id:varint(), slot:varint(), name:text()});
    return {level, units, augments, summons, choices:text()};
  };
  const version = varint(), stage = varint();
  return {version, stage, a:board(), b:board(), rest:bytes.length - at};
}

test('board coordinates, augment timing and the share format match Fight Lab',()=>{
  assert.equal(slotOf(0,3),0);   // 掌盟前排最左 → A1
  assert.equal(slotOf(6,0),27);  // 后排最右 → D7
  assert.deepEqual(['2-1','2-5','3-2','4-1','4-2','6-2'].map(augmentsBy),[1,1,2,2,3,3]);
  assert.equal(augmentsBy('1-4'),0);
  const big = {level:9,units:[{champion_id:200,slot:27,star:3,items:[150,2]}],augments:[300],summons:[{trait_id:8,slot:5,name:'Infernal Idol'}]};
  const out = decode('https://x/#f='+encodeFight(5,big,{units:[],augments:[],summons:[]}));
  assert.deepEqual(out,{version:1,stage:5,rest:0,a:{...big,choices:''},b:{level:0,units:[],augments:[],summons:[],choices:''}});
});

test('a real-shaped fight becomes a decodable link with mapped units, items, augments and summons',async()=>{
  const map = JSON.parse(fs.readFileSync(new URL('../fightlab-map.json', import.meta.url),'utf8'));
  const schema = {metadata:{source:map.fightLab.source},
    champions:[{id:0,api_name:'DA_Kayle19',name:'Kayle'},{id:1,api_name:'DA_Olaf19',name:'Olaf'}],
    items:[{id:17,api_name:'DA_GuinsoosRageblade',name:"Guinsoo's Rageblade"}],
    augments:[{id:40,api_name:'DA_LuckyGloves',name:'Lucky Gloves'}],
    traits:[{id:8,api_name:'DA_DemonVision19',name:'Rock'}]};
  const piece = (slug,x,y,star,equip=[]) => ({picture:`mode19s20/hero/s19_head_${slug}.png`,x,y,star_num:star,equip_list:equip.map(equip_id=>({equip_id}))});
  const detail = {battle_id:'9', specific_user_battle:{nickname:'甲',ranking:1}, member_battle_list:[
    {nickname:'甲', ranking:1, hex_buff_list:[{name:'幸运手套',picture:'https://x/gamedata/hex/luckygloves3.png'},{name:'未知',picture:'https://x/u.png'}],
      charts:{x_label_values:['2-5'],values_left:[],values_right:[{title:'人口',dataArray:[50]}]},
      reviews:[{number:'2-5',
        discs_bottom_info:{nick_name:'甲',is_win:1,piece_map:{1:piece('kayle',0,0,2,[2010,99999]),2:piece('infernalidol',3,3,1),3:piece('drum',1,3,1)}},
        discs_top_info:{nick_name:'乙',piece_map:{1:piece('olaf',6,3,1)}}}]},
    {nickname:'乙', ranking:2, hex_buff_list:[], charts:{x_label_values:[],values_left:[],values_right:[]}}]};
  const replies = {
    '/go/customize_search/search_type_keyword':{userList:[{userId:'u',userAppNum:'1'}]},
    '/go/mine/card/get_list':{jgCard:{intent:'qtpage://jgame/battle?scene=s'}},
    '/go/jgame/get_basic_info':{nickname:'甲',area_name:'IOS一区'},
    '/go/jgame/get_battle_list':{battle_list:[{battle_id:'9'}]},
    '/go/jgame/get_battle_detail':detail};
  const transport = async url => {
    if (url.endsWith('set19_schema.json')) return Response.json(schema);
    return Response.json({result:0,data:replies[new URL(url).pathname]});
  };
  const out = await fightLink({appId:'1'},'c',transport);
  assert.equal(out.round,'2-5');
  assert.equal(out.realResult,'胜');
  assert.ok(out.link.startsWith(map.fightLab.url+'#f='));
  const f = decode(out.link);
  assert.equal(f.stage,2);
  assert.deepEqual(f.a.units,[{champion_id:0,slot:21,star:2,items:[17]}]);
  assert.deepEqual(f.a.summons,[{trait_id:8,slot:3,name:'Infernal Idol'}]);
  assert.deepEqual(f.a.augments,[40]);  // 2-5 时只选了第一个强化符文
  assert.equal(f.a.level,5);
  assert.deepEqual(f.b.units,[{champion_id:1,slot:6,star:1,items:[]}]);
  assert.equal(out.names['凯尔'],'Kayle');
  assert.ok(out.skipped.some(s=>s.includes('drum')) && out.skipped.some(s=>s.includes('99999')));
  assert.doesNotMatch(out.link,/甲|乙/);
  await assert.rejects(fightLink({appId:'1',round:'3-1'},'c',transport),/没有玩家对战.*可导出的回合：2-5/);
});
