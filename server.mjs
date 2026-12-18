import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {z} from 'zod';
import {status,lookup,guides,meta,notices} from './public.mjs';
import {readFileSync} from 'node:fs';
import {player,summarize,profileFile} from './player.mjs';
import {bind,leaderboard,resolveTarget,validKey} from './bindings.mjs';
import {battle} from './battle.mjs';
import {fightLink} from './simlink.mjs';

const server = new McpServer({name:'jcc-local', version:'1.0.0'});
// 默认账号的显示名只放在本机 profile.json 的 defaultName，不进仓库。群聊里「我」指发消息人绑定的账号，默认账号只在本机命令行没有发消息人时使用。
let defaultName = '';
try {
  const n = JSON.parse(readFileSync(profileFile(),'utf8')).defaultName;
  if (typeof n === 'string') defaultName = n.replace(/[\p{Cc}]/gu,'').trim().slice(0,40);
} catch {}
const self = defaultName ? `默认账号「${defaultName}」` : '本机登记的默认账号';
const keyword = z.string().trim().max(70).optional();
const who = {appId:z.string().regex(/^\d{1,24}$/).optional(),nickname:z.string().trim().min(1).max(30).optional(),
  area:z.string().trim().min(1).max(20).optional(),qq:z.string().regex(/^\d{5,12}$/).optional(),tft:z.boolean().optional()};
const limit = z.number().int().min(1).max(30).optional();
const offset = z.number().int().min(0).max(200000).optional();
// 发消息人身份由 AstrBot 的 jcc 插件在调用前写进 _sender（QQ 号）和 _group（群号），不出现在给模型看的参数里。
// 这些工具用宽松结构接收它们，其余工具会丢弃未知参数。
const context = a => ({_sender:validKey(a._sender) ? a._sender : undefined,
  _group:typeof a._group === 'string' && /^[\w.@:-]{1,80}$/.test(a._group) ? a._group : undefined});
function tool(name,description,inputSchema,run,{openWorldHint=true,identity=false,readOnly=true}={}) {
  const schema = identity ? z.looseObject(inputSchema) : inputSchema;
  server.registerTool(name,{description,inputSchema:schema,
    annotations:{readOnlyHint:readOnly,destructiveHint:false,openWorldHint}},
    async (args,extra)=>{
      try {
        if (identity) {
          const {_sender,_group,...rest} = args;
          args = {...Object.fromEntries(Object.entries(rest).filter(([k])=>k in inputSchema)),...context(args)};
        }
        const output = await run(args,extra.signal);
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
const whom = `查谁：appId 为完整数字掌盟 ID，保留前导零；或 nickname，可填金铲铲昵称或掌盟/微信昵称，须是完整昵称，大小写不限，area 可选，如「IOS时空裂痕」或「时空裂痕」，不要为了它追问用户；或 qq，填群友的 QQ 号，查对方绑定的账号。都不填就查发消息的人自己绑定的账号：用户说「我」「我的」或没说查谁时直接不填参数调用，不要追问掌盟 ID、大区或 QQ，系统会自动带上发消息人；没绑定时工具会返回绑定方法，照着告诉用户即可。本机命令行没有发消息人时查${self}。`;
const kind = a => a.tft ? 'tft' : 'jcc';
const target = async a => ({...a,...await resolveTarget(a),kind:kind(a)});
const tftNote = 'tft=true 查云顶之弈（英雄联盟端游里的自走棋），默认查金铲铲（手游）；用户提到云顶、云顶之弈、LOL 下棋时设 tft=true，云顶之弈昵称是「名字#编号」，只写名字也行。';
tool('jcc_player',`实验性掌盟查询，返回金铲铲或云顶之弈的段位与最近战绩。${tftNote}${whom}同名角色有多个时工具会自动挑一个（先看指定大区，再看段位高低），其余列在 otherMatches，直接展示结果并顺带提一句即可，不要让用户再确认。搜不到时改用掌盟 ID。这里每局只有最终阵容；要分析某一局的过程（经济、血量、装备时间、对手）用 jcc_battle。不接收凭据。`,
  {...who,limit},async a=>player(await target(a)),{identity:true});
tool('jcc_battle',`单局复盘（金铲铲或云顶之弈，${tftNote}云顶之弈没有强化符文、人口和走势图）。取一局的完整数据：每回合血量、金币、人口、输赢、对手、场上阵容与装备、伤害最高的两个棋子；装备第一次上场的时间线；选中的强化符文（含效果）、羁绊、最终阵容；同局其他 7 人的名次、符文、羁绊、阵容和血量金币人口曲线。用户要复盘、分析某局哪里有问题、问装备什么时候做的、经济或血量走势、别人怎么玩的时候用它，拿到后结合金铲铲知识直接分析。game 为倒数第几局，1 是最近一局；battleId 指定对局 ID 时优先。追问同一局时，上下文里还有这局的数据就直接用，不要重复调用；已经没有了，就用之前结果里的 game.battleId 重新取，不要用 game，因为打了新的一局后「最近一局」会变。查谁的规则同 jcc_player：用户说「我」或没说查谁时直接不填。不接收凭据。`,
  {...who,game:z.number().int().min(1).max(50).optional(),battleId:z.string().regex(/^\d{1,24}$/).optional()},
  async a=>battle(await target(a)),{identity:true});
tool('jcc_simulate',`把某一局某个回合的玩家对战导出成 TFT Fight Lab 战斗模拟器链接（金铲铲或云顶之弈当前赛季，${tftNote}）：双方棋子、站位、星级、装备、强化符文和人口都带上，打开就能重放这场对位，还能拖动棋子、换装备重新模拟，模拟器也会给出改站位的建议。用户想验证站位或对位、想在模拟器里试试、想知道换个摆法能不能赢时用它。round 填回合如「4-3」，不填为最后一场双方阵容都完整的对战；查谁和哪一局的规则同 jcc_battle，追问同一局时用之前结果里的 battleId。把 link 原样发给用户，并说明模拟器是英文界面、names 是中英对照、结果只是参考。不接收凭据。`,
  {...who,game:z.number().int().min(1).max(50).optional(),battleId:z.string().regex(/^\d{1,24}$/).optional(),
   round:z.string().regex(/^\d-\d$/).optional()},async a=>fightLink(await target(a)),{identity:true});
tool('jcc_bind',`把发消息的人自己的 QQ 和掌盟账号绑定，绑定后他说「我的战绩」「复盘我最近一局」就查他自己的账号，金铲铲和云顶之弈共用这个绑定。action：bind（默认）需要 appId（掌盟 App「我」页面的数字掌盟 ID，保留前导零）或 nickname（金铲铲昵称，area 可选；用云顶之弈昵称绑定时设 tft=true）；unbind 解绑；show 查看自己现在绑的是哪个号。只作用于发消息人自己，系统会自动带上发消息人身份，不能替别人绑定或解绑。用户说「绑定掌盟 ID ……」「我的金铲铲号是 ……」「解绑掌盟」「我绑的是哪个号」时用它，把结果里的 bound 和 note 告诉用户。不接收凭据。`,
  {action:z.enum(['bind','unbind','show']).optional(),appId:who.appId,nickname:who.nickname,area:who.area,tft:who.tft},
  a=>bind({...a,kind:kind(a)}),{identity:true,readOnly:false});
tool('jcc_leaderboard','群内段位排行：把在本群绑定过掌盟账号的群友按金铲铲段位排名（tft=true 按云顶之弈段位），带各自最近排位的均名、前四率。limit 为每人读取的最近对局数。用户问「群里谁段位最高」「群排行」「群友段位榜」时用它。',
  {limit,tft:who.tft},(a,signal)=>leaderboard({...a,kind:kind(a)},undefined,signal),{identity:true});
tool('jcc_review','本地分析用户提供的八人对局记录，按赛季与模式分组，计算均名、前四率和常用棋子表现。按需结合 jcc_meta 分析。',
  {matches:z.array(z.object({season:z.string().max(50),mode:z.string().max(50),rank:z.number().int().min(1).max(8),
    heroes:z.array(z.string().min(1).max(40)).max(20).optional()})).min(1).max(200)},
  ({matches})=>({summary:summarize(matches.map(m=>({...m,units:(m.heroes||[]).map(name=>({name}))})))}),{openWorldHint:false});
await server.connect(new StdioServerTransport());
