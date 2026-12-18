# 金铲铲国服只读 MCP

Node.js 22.1+，通过标准输入输出连接 MCP 客户端。入口为 `server.mjs`。本页命令均在项目根目录运行。

## 项目状态（2026-12-18）

- 已实测腾讯游戏资料、阵容攻略、更新公告和 DataJ 统计。离线复盘可处理用户提供的八人对局。
- 2026-12-16 已用真实账号跑通掌盟 QQ 与微信双渠道扫码登录与查询：QQ 或微信扫码登录 → 按掌盟 ID 或昵称找人 → 金铲铲名片 → 战绩翻页，装备按当前赛季资料翻译。登录不需要设备标识；微信扫码走官方移动应用扫码 SDK，无需浏览器或模拟器。
- 尚未找到金铲铲网页版个人战绩页。官网 jcc.qq.com 登录后可查看绑定角色，DataJ 提供汇总统计。已实测用 QQ 登录的掌盟账号查询微信区角色的可见战绩。设置默认掌盟 ID 只会选择查询目标，不会切换登录账号。
- 2026-12-18 接入云顶之弈（英雄联盟端游）：同一个掌盟登录，按 `tft=true` 查云顶之弈名片、战绩、单局复盘并导出模拟器，已用 S19「棱彩音乐盛典」的真实对局核对。
- 2026-12-18 去掉了手工维护的好友名单和截图识别，改为群友把自己的 QQ 和掌盟账号绑定，见下文「QQ 绑定」。
- 共 11 个工具。当前 T3 Code 会话无权修改项目的 MCP 设置，可在项目内直接调用。
- 2026-12-16 已接入 AstrBot，群聊可通过机器人调用全部工具，见下文「接入 AstrBot」。

## QQ 绑定

群里每个人都可以把自己的 QQ 和掌盟账号绑定，之后对机器人说「我的战绩」「复盘我最近一局」就查他自己的账号。

- 绑定：对机器人说「绑定掌盟 ID 123456789」（掌盟 App「我」页面的数字 ID，保留前导零），或「绑定金铲铲昵称 某某」「绑定云顶昵称 名字#编号」。对应工具 `jcc_bind`，`action` 为 `bind`、`unbind`、`show`。绑的是整个掌盟账号，金铲铲和云顶之弈共用。
- 绑定和解绑只作用于发消息的人自己。发消息人的 QQ 由仓库里的 AstrBot 插件 `astrbot/astrbot_plugin_jcc` 在每次调用 jcc 工具前写进隐藏参数 `_sender`（群号写进 `_group`），并先删掉模型自己填的值，模型看不到也改不了，群友没法替别人绑定。没有插件时绑定直接报错。
- 查询时优先用明确给出的掌盟 ID 或昵称，其次是 `qq` 参数指定的已绑定群友，再次是发消息人自己的绑定。发消息人没绑定时返回绑定方法，不再退回默认账号；默认账号只在本机命令行（没有发消息人）时使用。
- 绑定时存下掌盟 ID 和掌盟内部的用户 ID，之后查询不用再搜索，掌盟搜索限流时也能查。
- 绑定记录在与 `profile.json` 同目录的 `bindings.json`，文件 600，可用 `JCC_BINDINGS` 改路径，只存 QQ 号、掌盟 ID、掌盟用户 ID、绑定的角色名、绑定时间和用过的群号，不含登录凭据。
- `jcc_leaderboard` 是群内段位排行：只排在本群绑定过、或在本群查过自己战绩的群友，`tft=true` 按云顶之弈段位。同级成员的胜点全部可用时才用胜点排序，否则并列；近期表现只统计样本中的排位。本机命令行没有群号时排全部绑定。

本机代为绑定（例如先把管理员自己的 QQ 绑上）：

```sh
node query.mjs bind '{"_sender":"QQ号","appId":"掌盟 ID"}'
node query.mjs bind '{"_sender":"QQ号","action":"show"}'
```

### 微信扫码

2026-12-16 已用真实微信账号端到端跑通掌盟微信扫码登录、会话续期与战绩查询（参考 [Looking08/Valorant-Plugin](https://github.com/Looking08/Valorant-Plugin) 与 [alemonx-game-hub](https://github.com/Looking08/alemonx-game-hub/blob/e03ff168433e1b22e1425cc2fa6ddc73ad472c66/runner/games/val.mjs) 公开的同源协议，使用掌盟开放平台 AppID `wx5a4a8ac0fd48303a`），已接入 `npm run login -- wx`：

1. `POST https://mlol.qt.qq.com/go/auth/get_sdk_ticket`（免登录态）获取 `sdk_ticket`。
2. `GET https://open.weixin.qq.com/connect/sdk/qrconnect`（掌盟 AppID + SHA-1 签名）生成应用名为「掌上英雄联盟」的 JPEG 二维码，无需浏览器或模拟器。
3. `GET https://long.open.weixin.qq.com/connect/l/qrconnect` 长轮询扫码与确认状态（408 / 404 / 405）。
4. `POST https://mlol.qt.qq.com/go/auth/login_by_wechat`（`mappid=10011`）换取 `ct`（7 天）、`wt`（30 分钟）与微信 `access_token`（1 小时），并用 `/go/auth/get_web_ticket` 校验。查询前自动续期 `ct`、`wt` 与 `/go/auth/refresh_third_token` 微信 token。

关于多设备共存：掌盟对同一账号只保留一份移动端 App 会话（iOS 与 Android 互踢），在本机用主号微信扫码会顶掉手机掌盟登录态。**推荐用法**：手机掌盟继续登录本人微信主号，本机 MCP 使用独立 QQ 小号会话（同样可查询微信区本人及公开好友战绩，双方互不干扰）。

关于好友列表：社区与公开资料中仍未找到掌盟对外或 H5 开放的金铲铲游戏好友列表接口（好友关系链与实时状态仅在原生 App 内部拉取），所以群内排行改用 QQ 绑定。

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
- 「查掌盟 ID 为……的近期金铲铲战绩」或「查某某的战绩」用 jcc_player，limit 最多 30 局，需要先完成扫码登录。群聊里不填参数查发消息人绑定的账号，`qq` 查已绑定的群友（见「QQ 绑定」）。本机命令行参数都不填时查本机 `~/.local/share/jcc-mcp/profile.json` 里登记的默认账号，格式为 `{"defaultAppId":"掌盟 ID","defaultName":"显示名"}`，可用 `JCC_PROFILE` 改路径。`defaultName` 可选，填了会写进工具说明，让模型知道「我的战绩」指谁；改完要重启 MCP。指定查询时二选一：appId 为完整数字掌盟 ID，保留前导零；或 nickname，可填金铲铲昵称或掌盟/微信昵称，须是完整昵称，大小写不限；area 可选，如「时空裂痕」。查询先用掌盟通用搜索，已经找到昵称一致（指定了大区就要在该大区）的角色时不再搜游戏角色索引，否则再搜一次；所以同名角色只在游戏索引里出现时，`otherMatches` 可能不全。跨区可重名，有多个同名角色时自动挑一个：先看指定大区，再看昵称是否完全一致，最后看段位高低，其余放在 `otherMatches`。指定的大区里没有时会改选其他大区，并在 `matchedBy` 里注明。掌盟只按完整昵称搜索，也不收录所有玩家；搜不到时改用掌盟 ID。返回段位、每局开局时间、名次、段位分变化、最终阵容的棋子星级和装备，以及分组摘要。掌盟列表里的 `end_time` 实为开局时间，所以字段叫 `start`。目标隐藏战绩、最近没有对局或登录失效时直接说明。
- 「复盘我最近一局」「这把哪里有问题」「装备是什么时候做的」用 jcc_battle。查谁的规则同 jcc_player，game 为倒数第几局（1 是最近一局），也可传 battleId。数据来自掌盟单局详情接口 `/go/jgame/get_battle_detail`，同样是非公开接口。返回每回合的血量、金币、人口、输赢、对手、场上阵容与装备和伤害最高的两个棋子；装备第一次上场的回合；选中的强化符文及效果、羁绊、最终阵容、存活回合、对玩家伤害、连胜连败、MVP；以及同局其他 7 人的名次、符文、羁绊、阵容和血量金币人口曲线。装备时间按对战时场上的阵容推算，看不到备战席，所以不等于合成时间；强化符文只有选中的三个，没有选择回合；没有商店、刷新次数和选秀数据。战绩列表一般能翻到最近 35 局左右，抽查的旧局都有完整详情。
- 「把 4-3 那场导进模拟器」「换个站位能不能赢」用 jcc_simulate。把某一局某回合的玩家对战导出成 [TFT Fight Lab](https://vitalogism.github.io/tft-fight-lab/) 的分享链接，带上双方棋子、站位、星级、装备、该回合已选的强化符文和人口，打开即可重放、拖动棋子、换装备再模拟。round 不填时取最后一场双方阵容都完整的对战。模拟器是英文界面，结果里的 `names` 是中英对照。金铲铲与模拟器的棋子、装备、强化符文对照保存在 `fightlab-map.json`，换赛季或模拟器更新数据后运行 `npm run fightlab-map` 重新生成（会下载 Community Dragon 的中英文资料，各约 24 MB），并检查它报出的未匹配项。站位换算：掌盟坐标 `y=3` 是前排、`x` 为 0 到 6，对应模拟器格子 `(3-y)*7+x`；前后排按近两千个棋盘的近战、远程分布核对过，对手棋盘与对手自己记录的同一场完全一致；左右方向与玩家记得的实战站位核对过（`x=0` 是玩家视角的最左列）。强化符文按 2-1、3-2、4-2 推算该回合已选几个。乐器、峡谷先锋等模拟器没有的单位会跳过并在 `skipped` 里列出。
- 「查一下某某的云顶之弈」「复盘我最近一把云顶」：jcc_player、jcc_battle、jcc_simulate 加 `tft=true`。掌盟接口是 `/go/exploit/get_basic_info`、`/go/exploit/get_battle_list`（`{scene, filter:'all'}`，以 `next_baton` 翻页）和 `/go/exploit/get_battle_detail`（`{scene, exploit_id}`），名片取 `tftCard`。云顶之弈昵称是 Riot ID「名字#编号」，只写名字也能匹配。与金铲铲的差别：列表的 `end_time` 是真正的结束时间（字段叫 `end`），详情的 `end_time` 反而是开局时间；掌盟只保留最近一段时间的对局，很久没打的玩家列表为空；详情没有走势图、人口和强化符文，每回合血量、金币取自玩家对战记录，对玩家伤害和淘汰数掌盟一律给 0，不展示。英雄和装备名取自 [云顶之弈资料](https://game.gtimg.cn/images/lol/act/img/tft/js/chess.js)。导出模拟器时头像和装备图标的文件名就是 Riot 英文 ID，直接对 Fight Lab，不用对照表；Fight Lab 只有当前的 Set 19，旧赛季的对局导不了。云顶之弈的棋子只有格子编号，1 到 7 号是前排（按一局里约一千七百个棋子的近战、远程分布核对）；对手一侧存的是对手自己棋盘旋转 180° 的样子，导出时转回去（与对手自己的记录逐格比对 158/158 一致）。没有强化符文，等级按场上棋子数估算，最后一场用结算等级。

## 掌盟搜索限流

掌盟的搜索接口有频率限制，超过后返回「操作太频繁，请稍后再试」（`err_msg` 为 `search limit`）。腾讯没有公开时长；2026-12-18 实测通用搜索一小时内恢复，按云顶之弈昵称的搜索（`gameId=lol`）限了一个多小时。限流只针对搜索，名片、战绩、详情接口不受影响。为少用搜索：

- 按掌盟 ID 查过的账号记住对应的掌盟用户 ID，以后不再搜索（对应关系不会变）。
- 按昵称（加大区）查过的人记住当时选中的账号 7 天，期间不再搜索；对方改了游戏昵称就重新搜。
- 按昵称查人先用通用搜索，找到同名角色就不再搜游戏昵称索引。
- 某类搜索（通用、按游戏）被限流一次就停 10 分钟，期间直接回复大约还要等几分钟，不反复去撞；另一类搜索照常用。
- 绑定过的群友完全不需要搜索。

这些记在与 `profile.json` 同目录的 `ids.json`（文件 600，可用 `JCC_IDS` 改路径），只有掌盟 ID、掌盟用户 ID、查询用过的昵称和大区、当时的同名角色列表和冷却截止时间。不靠伪造设备标识或轮换账号绕过限流，那样容易让登录用的小号被封。

## 来源与边界

[腾讯官网配置](https://jcc.qq.com/data-js/basicConfig.js)和[版本索引](https://game.gtimg.cn/images/lol/act/jkzlk/js/config/versiondataconfig.js)决定当前赛季和文件路径。腾讯资源编号与游戏公告的补丁号不同。官方攻略来自作者投稿，发布日期可能早于补丁。[DataJ](https://www.dataj.cc/comp) 为第三方公开样本，只覆盖其页面提供的统计行。每条来源独立更新，不能把页面样本直接当作全服结果。按需读取，公开响应缓存五分钟，不执行远端脚本。

掌盟接口不公开，协议参考了社区实现 [koishi-plugin-jgame](https://cdn.jsdelivr.net/npm/koishi-plugin-jgame@0.1.2/lib/index.js) 和 [mimi](https://github.com/leiyi2000/mimi/blob/main/plugins/lol/README.md)，字段可能随掌盟更新变化。用非官方客户端登录有账号被限制的风险，建议用 QQ 小号。

`npm run login` 和 `npm run login -- qq` 用于 QQ 扫码登录（在本机用无界面 Google Chrome 打开授权页）；`npm run login -- wx` 用于微信扫码登录（纯 HTTP 调用掌盟取票与微信官方移动应用扫码 SDK，不需要浏览器）。两种方式都会将二维码保存在本次登录专用的临时目录中，结束时自动清理，不接受自定义截图路径。`npm run login -- --help` 可离线查看用法。

会话保存在 `~/.local/share/jcc-mcp/secrets/mlol-session.json`，权限 600，可用 `JCC_ZM_SESSION` 改路径。网页凭证约 30 分钟、长期凭证约 7 天（微信渠道额外包含约 1 小时的第三方 token），查询前会自动续期并写回文件。续期失败时提示重新扫码。

不要把会话凭据发在聊天中、写入源码或作为工具参数。此服务不操作手机，不缓存个人数据。战绩会作为工具结果进入当前会话。若没有可用授权，可用 jcc_review 分析手头记录。

## 直接使用

T3 Code 尚未注册服务时也可以运行以下命令。查询公开资料需要网络。每次启动一个临时 MCP 客户端和本地服务，查询结束自动关闭。

```sh
node query.mjs help
node query.mjs status
node query.mjs lookup '{"kind":"hero","keyword":"金克丝"}'
node query.mjs meta '{"keyword":"凯尔","minimum":1000,"limit":3}'
node query.mjs guides '{"keyword":"金克丝","detail":true,"limit":1}'
```

要在 T3 Code 中长期启用，可在有环境设置权限的会话里要求注册名为 jcc 的 stdio MCP。命令使用 `node` 的绝对路径，唯一参数使用所选安装目录中 `server.mjs` 的绝对路径。公开查询不需要密钥。

## 接入 AstrBot

AstrBot 运行在本机 OrbStack 虚拟机 `ubuntu` 的 Docker 容器 `astrbot` 里，数据卷为虚拟机的 `/home/teambreaker/astrbot/data`，容器内路径 `/AstrBot/data`。容器自带 Node，MCP 以 stdio 方式由 AstrBot 启动。

| 位置（容器内） | 内容 |
| --- | --- |
| `/AstrBot/data/jcc-mcp/app` | 运行时代码和依赖 |
| `/AstrBot/data/jcc-mcp/state` | 掌盟会话、默认账号、QQ 绑定、掌盟 ID 缓存，目录 700、文件 600 |
| `/AstrBot/data/mcp_server.json` 的 `jcc` 项 | `node /AstrBot/data/jcc-mcp/app/server.mjs`，用 `JCC_ZM_SESSION`、`JCC_PROFILE` 指向上面的状态文件；绑定和缓存默认放在 `profile.json` 同目录 |
| `/AstrBot/data/plugins/astrbot_plugin_jcc` | 写入真实发消息人的插件 |

更新代码：在仓库根目录运行 `npm run deploy:astrbot`。它复制运行时文件和插件并在容器里 `npm ci`，不覆盖容器里已有的状态，因为容器会自行续期凭证；QQ 绑定只在容器里产生，不从 Mac 同步。在 Mac 上重新扫码登录后，运行 `npm run deploy:astrbot -- --sync-state` 同步过去。新扫码会产生新的登录，旧副本可能随之失效，所以每次重新登录后都要同步。

AstrBot 只在启动时读取 `mcp_server.json`。改这个文件后需要 `orb -m ubuntu docker restart astrbot`，机器人会离线几十秒；只更新代码时 MCP 子进程下次重启才会换新，可在 AstrBot 面板的 MCP 页里停用再启用 jcc。接入前的原配置备份为 `mcp_server.json.bak-20261216-jcc`。

群聊注意事项：

- 不填参数的查询指发消息人自己绑定的账号，结果里的 `matchedBy` 标明「发消息人绑定的账号」。没绑定的人会收到绑定方法。
- 工具结果会完整存进 AstrBot 的会话历史，所以可以接着追问同一局。按当前配置（`unique_session=false`，`max_turns=10`），整个群共用一个会话，只保留最近 10 轮；群里任何人的一次提问算一轮，超出后最早的一轮会被丢掉。数据被挤出去后，工具说明要求模型用结果里的 `game.battleId` 重新取，不会误换成新打的那一局。
- 群里任何人都能借机器人查询公开战绩，也能用 `qq` 查已绑定群友的战绩（这些战绩本来就能按昵称查到）。查询都走同一个 QQ 小号，掌盟搜索有频率限制（会返回「操作太频繁」），频繁调用可能触发风控；绑定过的账号不需要搜索。
- AstrBot 自带的备份只打包数据库、插件、插件数据和配置等目录，不含 `jcc-mcp`。直接整体备份或复制数据卷时，掌盟会话文件会一起带走。
