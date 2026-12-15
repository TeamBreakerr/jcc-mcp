# 金铲铲国服只读 MCP

Node.js 22.1+，通过标准输入输出连接 MCP 客户端。入口为 `server.mjs`。开发工作区与本机安装副本 `~/.local/share/jcc-mcp/1.0.0/` 分开，开发改动不会自动发布。

## 项目状态（2026-12-16）

- 已实测腾讯游戏资料、阵容攻略、更新公告和 DataJ 统计。离线复盘可处理用户提供的八人对局。
- 掌盟适配器仅通过模拟测试。尚未找到可供第三方接入的官方登录流程，真实账号查询、可见性和返回字段仍待验证。
- 已确认[腾讯应用宝 Mac 版支持运行安卓应用](https://sj.qq.com/faq/mac/20261125/mac-app-store-product-introduction.html)。尚未实测掌盟在该环境中的兼容性和微信登录，客户端登录也不会自动给 MCP 授权。
- 本机已安装命令行入口。T3 Code 暂未全局注册服务。

## 从仓库运行

在仓库根目录安装锁定版本的依赖，运行离线测试并列出查询命令。

```sh
npm ci --ignore-scripts
npm test
node query.mjs help
```

`npm run smoke` 通过真实 MCP 客户端访问公开数据，不携带个人凭据。联网查询可使用 `node query.mjs status`。

## 直接提问

- 「当前补丁是什么？最新一次更新改了哪些英雄？」用 jcc_status 核对日期，jcc_notices 查标题再按原始字符串 ID 查正文。图片内容需查看原文。
- 「金克丝有什么羁绊和技能？无尽之刃怎么合？」用 jcc_lookup 查询 hero、job、race、equipment 或 augment。
- 「带凯尔的阵容里，样本超过 1000 局的哪些前四率高？」用 jcc_meta 的 keyword 和 minimum，再用 jcc_guides 查运营、站位和装备。两处阵容命名可能不同，按核心英雄核对。
- 「帮我分析这几局排位」用 jcc_review 传入 matches 数组。每条包含 season、mode、rank 和可选 heroes 名称数组。仅适用八人模式，常用英雄统计是终局相关性，无法单凭阵容还原经济决策。
- 「查掌盟 ID 为……的近期金铲铲战绩」用 jcc_player。此功能为实验性，默认无授权。只按完整数字掌盟 ID 精确匹配，保留前导零，不取模糊搜索的首项。仅返回当前登录会话有权看到的名片对应角色、首批战绩和分组摘要。未用真实账号测试，字段或权限变化时可能不可用。

## 来源与边界

[腾讯官网配置](https://jcc.qq.com/data-js/basicConfig.js)和[版本索引](https://game.gtimg.cn/images/lol/act/jkzlk/js/config/versiondataconfig.js)决定当前赛季和文件路径。腾讯资源编号与游戏公告的补丁号不同。官方攻略来自作者投稿，发布日期可能早于补丁。[DataJ](https://www.dataj.cc/comp) 为第三方公开样本，只覆盖其页面提供的统计行。每条来源独立更新，不能把页面样本直接当作全服结果。按需读取，公开响应缓存五分钟，不执行远端脚本。

[掌盟适配参考](https://cdn.jsdelivr.net/npm/koishi-plugin-jgame@0.1.2/lib/index.js)是非公开接口的社区实现。仅在明确授权后为服务进程单独配置 JCC_ZM_COOKIE，使用受保护的密钥引用。不要把会话凭据发在聊天中、写入源码或作为工具参数。此服务不提取或自动续期凭据，不操作手机，不缓存个人数据。战绩会作为工具结果进入当前会话。若没有可用授权，可用 jcc_review 分析手头记录。

## 直接使用

T3 Code 尚未注册服务时也可以运行以下命令。查询公开资料需要网络。每次启动一个临时 MCP 客户端和本地服务，查询结束自动关闭。

```sh
node ~/.local/share/jcc-mcp/1.0.0/query.mjs help
node ~/.local/share/jcc-mcp/1.0.0/query.mjs status
node ~/.local/share/jcc-mcp/1.0.0/query.mjs lookup '{"kind":"hero","keyword":"金克丝"}'
node ~/.local/share/jcc-mcp/1.0.0/query.mjs meta '{"keyword":"凯尔","minimum":1000,"limit":3}'
node ~/.local/share/jcc-mcp/1.0.0/query.mjs guides '{"keyword":"金克丝","detail":true,"limit":1}'
```

要在 T3 Code 中长期启用，可在有环境设置权限的会话里要求注册名为 jcc 的 stdio MCP。命令使用 `node` 的绝对路径，唯一参数使用所选安装目录中 `server.mjs` 的绝对路径。公开查询不需要密钥。
