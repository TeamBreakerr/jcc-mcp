import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import assert from 'node:assert/strict';
const c = new Client({name:'smoke',version:'1'});
await c.connect(new StdioClientTransport({command:process.execPath,args:['server.mjs'], env:{
  JCC_ZM_SESSION:'/nonexistent/jcc-session.json',JCC_PROFILE:'/nonexistent/profile.json',JCC_BINDINGS:'/nonexistent/bindings.json'
}}));
try {
  const {tools}=await c.listTools();
  assert.equal(tools.length,11);
  async function query(name,args={}) {
    const r=await c.callTool({name:'jcc_'+name,arguments:args});
    if(r.isError) throw Error(name+': '+r.content[0].text);
    const data=JSON.parse(r.content[0].text);
    console.log(name,JSON.stringify(data.results?.[0] ?? data).slice(0,135));
    if(data.results) assert.ok(data.results.length);
    return data;
  }
  const s=await query('status');
  assert.ok(s.dataJ.patch);
  for (const kind of ['hero','equipment','augment','job','race']) await query('lookup',{kind});
  const g=await query('guides',{detail:true});
  assert.ok(g.results[0].board.length);
  await query('meta',{minimum:50});
  const news=await query('notices',{keyword:'版本'});
  assert.ok((await query('notices',{id:news.results[0].id})).text);
  await query('review',{matches:[{season:'测试',mode:'排位',rank:3}]});
  const r=await c.callTool({name:'jcc_player',arguments:{appId:'000000000'}});
  assert.ok(r.isError && r.content[0].text.includes('未启用'));
  assert.equal((await query('leaderboard')).bound,0);
  const b=await c.callTool({name:'jcc_bind',arguments:{appId:'000000000'}});
  assert.ok(b.isError && b.content[0].text.includes('本人发起'));
  console.log(tools.length+' tools OK, no player data requested');
} finally {await c.close()}
