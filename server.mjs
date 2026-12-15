import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {z} from 'zod';
import {status,lookup,guides,meta,notices} from './public.mjs';
import {player,summarize} from './player.mjs';

const server = new McpServer({name:'jcc-local', version:'1.0.0'});
const keyword = z.string().trim().max(70).optional();
const limit = z.number().int().min(1).max(30).optional();
const offset = z.number().int().min(0).max(200000).optional();
function tool(name,description,inputSchema,run,openWorldHint=true) {
  server.registerTool(name,{description,inputSchema,annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint}},
    async args=>{
      try {
        const output = await run(args);
        return {content:[{type:'text',text:JSON.stringify(output)}]};
      } catch (error) {
        const text = error instanceof SyntaxError ? '数据解析失败，请检查上游格式' : error.message;
        return {isError:true,content:[{type:'text',text}]};
      }
    });
}
tool('jcc_status','查询国服金铲铲当前赛季、腾讯资源版本、最近公告和 DataJ 补丁及更新时间。',{},status);
tool('jcc_lookup','查询腾讯当前赛季英雄、装备、强化符文、职业或特质。可按名称、ID、技能、羁绊搜索，支持分页。',
  {kind:z.enum(['hero','equipment','augment','job','race']),keyword,limit,offset},lookup);
tool('jcc_guides','腾讯官网阵容攻略。按阵容、英雄或攻略 ID 查询。detail=true 返回站位、出装、运营、克制和搜牌节奏，每页最多三套。',
  {keyword,limit,offset,detail:z.boolean().optional()},guides);
tool('jcc_meta','DataJ 国服阵容统计，含样本量、前四率、登顶率、平均排名和出场数。支持以阵容、英雄和羁绊过滤。',
  {keyword,sort:z.enum(['top4Rate','topRate','avgPlacement','pickRate','sampleCount']).optional(),
   minimum:z.number().int().nonnegative().optional(),limit},meta);
tool('jcc_notices','腾讯金铲铲官网最近 25 条公告。先按标题关键词搜索，再传字符串 id 读取正文。offset 为正文字符位置。',
  {keyword,id:z.string().regex(/^\d+$/).optional(),offset,limit},notices);
tool('jcc_player','实验性掌盟查询。仅在用户明确指定掌盟 ID 时查询授权会话可见的金铲铲名片与战绩。ID 必须保留前导零，不接收凭据。',
  {appId:z.string().regex(/^\d{1,24}$/),limit},player);
tool('jcc_review','本地分析用户提供的八人对局记录，按赛季与模式分组，计算均名、前四率和常用棋子表现。按需结合 jcc_meta 分析。',
  {matches:z.array(z.object({season:z.string().max(50),mode:z.string().max(50),rank:z.number().int().min(1).max(8),
    heroes:z.array(z.string().min(1).max(40)).max(20).optional()})).min(1).max(200)},
  ({matches})=>({summary:summarize(matches.map(m=>({...m,units:(m.heroes||[]).map(name=>({name}))})))}),false);
await server.connect(new StdioServerTransport());
