import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {fileURLToPath} from 'node:url';

const [command, params = '{}'] = process.argv.slice(2);
const client = new Client({name:'jcc-query',version:'1.0.0'});
try {
  const entry = fileURLToPath(new URL('./server.mjs', import.meta.url));
  const keys = ['player','battle','simulate','leaderboard'].includes(command) ? ['JCC_ZM_COOKIE','JCC_ZM_SESSION','JCC_PROFILE'] : [];
  if (!command || ['friends','help'].includes(command)) keys.push('JCC_PROFILE');
  if (['leaderboard','friends'].includes(command)) keys.push('JCC_FRIENDS');
  const env = Object.fromEntries(keys.filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
  await client.connect(new StdioClientTransport({command:process.execPath,args:[entry],env}));
  const {tools}=await client.listTools();
  if (!command || command==='help') {
    for (const t of tools) console.log(t.name.slice(4),t.description);
  } else {
    const tool = tools.find(t=>t.name==='jcc_'+command);
    if (!tool) throw Error('未知命令，请运行 help');
    let args;
    try { args=JSON.parse(params); } catch { throw Error('参数须为 JSON 对象'); }
    const options = command==='leaderboard' ? {timeout:300000} : undefined;
    const result = await client.callTool({name:tool.name,arguments:args},undefined,options);
    if (result.isError) throw Error(result.content[0].text);
    console.log(JSON.stringify(JSON.parse(result.content[0].text),null,2));
  }
} catch(e) {
  console.error(e.message);
  process.exitCode=1;
} finally { await client.close(); }
