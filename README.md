# 金铲铲国服只读 MCP

Node.js 22.1+，通过标准输入输出连接 MCP 客户端。入口为 `server.mjs`。本页命令均在项目根目录运行。

## 项目状态（2026-12-16）

- 已实测腾讯游戏资料、阵容攻略、更新公告和 DataJ 统计。离线复盘可处理用户提供的八人对局。
- 2026-12-16 已用真实账号跑通掌盟 QQ 与微信双渠道扫码登录与查询：QQ 或微信扫码登录 → 按掌盟 ID 或昵称找人 → 金铲铲名片 → 战绩翻页，装备按当前赛季资料翻译。登录不需要设备标识；微信扫码走官方移动应用扫码 SDK，无需浏览器或模拟器。
- 尚未找到金铲铲网页版个人战绩页。官网 jcc.qq.com 登录后可查看绑定角色，DataJ 提供汇总统计。已实测用 QQ 登录的掌盟账号查询微信区角色的可见战绩。设置默认掌盟 ID 只会选择查询目标，不会切换登录账号。
- 已通过本机 MCP 客户端验证 11 个工具，包括本地名单和段位榜。当前 T3 Code 会话无权修改项目的 MCP 设置，可在项目内直接调用。
- 2026-12-16 已接入 AstrBot，群聊可通过机器人调用全部 11 个工具，见下文「接入 AstrBot」。

## 好友段位榜

可以用一份名单长期查询，也可以离线读取游戏内的排行榜截图。两种方式都不会把同局的陌生玩家当作好友。

### 按名单更新段位

在本机用 `npm run friends` 查看登记的名单，用 `npm run leaderboard` 更新榜单。MCP 对应 `jcc_friends` 和 `jcc_leaderboard`。排名默认包含本人，只有本人可见时不报第一名。

本机名单保存在与 `profile.json` 同目录的 `friends.json`，默认路径为 `~/.local/share/jcc-mcp/friends.json`，可用 `JCC_FRIENDS` 指定。名单不包含登录凭据。导入使用本地命令，新增或更新时合并重复项，不会覆盖其他好友。输入支持每行一个掌盟 ID 的文本文件，也支持以下 JSON 数组。下方均为示例。

```json
[
  {"appId":"000000001","alias":"队友甲"},
  {"nickname":"示例昵称","area":"IOS时空裂痕","alias":"队友乙"}
]
```

```sh
npm run roster -- add < ~/friends.json
npm run friends
npm run leaderboard
```

移除部分成员可用 `npm run roster -- remove < ~/remove.json`，文件中仅放要移除的条目。只比较一次时向 `jcc_leaderboard` 传入 `members` 数组，不改本机名单。设置 `includeSelf: false` 排除本人，`limit` 指每人读取的最近对局数，默认 20，最多 30。

榜单按掌盟显示的段位和小段排序。同级成员的胜点全部可用时才用胜点排序，否则并列。近期表现仅统计样本中的标准排位，按赛季分开计算，不用于打破并列。重复角色只算一次。未定级或段位无法识别的成员列在 `unranked`，隐藏、无权访问或无法核对角色的成员列在 `unavailable`。

### 从截图读取排名

在装有 Swift 命令行工具的 Mac 上，使用 `npm run snapshot -- ~/榜单1.png ~/榜单2.png`。仅在本机调用 Vision 识别指定图片，无需登录，不会上传图片、联网查询或写入名单。不要把不同赛季或模式的榜单混在一起。

适用于昵称和段位在同一横行的截图。输出按识别出的段位重新排序，分数缺失或截图不全时名次可能与原榜不同。跨页同名同段位按重叠行合并。请核对 `verify` 原文及漏行，重名冲突或无法配对的行放在 `review`，不计入排名。已用合成中文榜单测试，尚未用真实游戏截图验证。

### 微信扫码与好友榜

2026-12-16 已用真实微信账号端到端跑通掌盟微信扫码登录、会话续期与战绩查询（参考 [Looking08/Valorant-Plugin](https://github.com/Looking08/Valorant-Plugin) 与 [alemonx-game-hub](https://github.com/Looking08/alemonx-game-hub/blob/e03ff168433e1b22e1425cc2fa6ddc73ad472c66/runner/games/val.mjs) 公开的同源协议，使用掌盟开放平台 AppID `wx5a4a8ac0fd48303a`），已接入 `npm run login -- wx`：

1. `POST https://mlol.qt.qq.com/go/auth/get_sdk_ticket`（免登录态）获取 `sdk_ticket`。
2. `GET https://open.weixin.qq.com/connect/sdk/qrconnect`（掌盟 AppID + SHA-1 签名）生成应用名为「掌上英雄联盟」的 JPEG 二维码，无需浏览器或模拟器。
3. `GET https://long.open.weixin.qq.com/connect/l/qrconnect` 长轮询扫码与确认状态（408 / 404 / 405）。
4. `POST https://mlol.qt.qq.com/go/auth/login_by_wechat`（`mappid=10011`）换取 `ct`（7 天）、`wt`（30 分钟）与微信 `access_token`（1 小时），并用 `/go/auth/get_web_ticket` 校验。查询前自动续期 `ct`、`wt` 与 `/go/auth/refresh_third_token` 微信 token。

关于多设备共存：掌盟对同一账号只保留一份移动端 App 会话（iOS 与 Android 互踢），在本机用主号微信扫码会顶掉手机掌盟登录态。**推荐用法**：手机掌盟继续登录本人微信主号，本机 MCP 使用独立 QQ 小号会话（同样可查询微信区本人及公开好友战绩，双方互不干扰）。

关于好友列表：微信登录本人掌盟账号后，已实测可直接读取本人名片、赛季总览统计与战绩，但社区与公开资料中仍未找到掌盟对外或 H5 开放的金铲铲游戏好友列表接口（好友关系链与实时状态仅在原生 App 内部拉取）。好友段位榜仍建议通过本机名单或游戏排行榜截图使用。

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
- 「查掌盟 ID 为……的近期金铲铲战绩」或「查某某的战绩」用 jcc_player，limit 最多 30 局，需要先完成扫码登录。参数都不填时查本机 `~/.local/share/jcc-mcp/profile.json` 里登记的默认账号，格式为 `{"defaultAppId":"掌盟 ID","defaultName":"显示名"}`，可用 `JCC_PROFILE` 改路径。`defaultName` 可选，填了会写进工具说明，让模型知道「我的战绩」指谁；改完要重启 MCP。指定查询时二选一：appId 为完整数字掌盟 ID，保留前导零；或 nickname，可填金铲铲昵称或掌盟/微信昵称，须是完整昵称，大小写不限；area 可选，如「时空裂痕」。查询同时搜金铲铲角色索引和掌盟用户昵称。跨区可重名，有多个同名角色时自动挑一个：先看指定大区，再看昵称是否完全一致，最后看段位高低，其余放在 `otherMatches`。指定的大区里没有时会改选其他大区，并在 `matchedBy` 里注明。掌盟只按完整昵称搜索，也不收录所有玩家；搜不到时改用掌盟 ID。返回段位、每局开局时间、名次、段位分变化、最终阵容的棋子星级和装备，以及分组摘要。掌盟列表里的 `end_time` 实为开局时间，所以字段叫 `start`。目标隐藏战绩、最近没有对局或登录失效时直接说明。
- 「复盘我最近一局」「这把哪里有问题」「装备是什么时候做的」用 jcc_battle。查谁的规则同 jcc_player，game 为倒数第几局（1 是最近一局），也可传 battleId。数据来自掌盟单局详情接口 `/go/jgame/get_battle_detail`，同样是非公开接口。返回每回合的血量、金币、人口、输赢、对手、场上阵容与装备和伤害最高的两个棋子；装备第一次上场的回合；选中的强化符文及效果、羁绊、最终阵容、存活回合、对玩家伤害、连胜连败、MVP；以及同局其他 7 人的名次、符文、羁绊、阵容和血量金币人口曲线。装备时间按对战时场上的阵容推算，看不到备战席，所以不等于合成时间；强化符文只有选中的三个，没有选择回合；没有商店、刷新次数和选秀数据。战绩列表一般能翻到最近 35 局左右，抽查的旧局都有完整详情。
- 「把 4-3 那场导进模拟器」「换个站位能不能赢」用 jcc_simulate。把某一局某回合的玩家对战导出成 [TFT Fight Lab](https://vitalogism.github.io/tft-fight-lab/) 的分享链接，带上双方棋子、站位、星级、装备、该回合已选的强化符文和人口，打开即可重放、拖动棋子、换装备再模拟。round 不填时取最后一场双方阵容都完整的对战。模拟器是英文界面，结果里的 `names` 是中英对照。金铲铲与模拟器的棋子、装备、强化符文对照保存在 `fightlab-map.json`，换赛季或模拟器更新数据后运行 `npm run fightlab-map` 重新生成（会下载 Community Dragon 的中英文资料，各约 24 MB），并检查它报出的未匹配项。站位换算：掌盟坐标 `y=3` 是前排、`x` 为 0 到 6，对应模拟器格子 `(3-y)*7+x`；前后排按近两千个棋盘的近战、远程分布核对过，对手棋盘与对手自己记录的同一场完全一致；左右方向与玩家记得的实战站位核对过（`x=0` 是玩家视角的最左列）。强化符文按 2-1、3-2、4-2 推算该回合已选几个。乐器、峡谷先锋等模拟器没有的单位会跳过并在 `skipped` 里列出。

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
| `/AstrBot/data/jcc-mcp/state` | 掌盟会话、默认账号、好友名单，目录 700、文件 600 |
| `/AstrBot/data/mcp_server.json` 的 `jcc` 项 | `node /AstrBot/data/jcc-mcp/app/server.mjs`，用 `JCC_ZM_SESSION`、`JCC_PROFILE`、`JCC_FRIENDS` 指向上面的状态文件 |

更新代码：在仓库根目录运行 `npm run deploy:astrbot`。它只复制运行时文件并在容器里 `npm ci`，不覆盖容器里已有的状态，因为容器会自行续期凭证。在 Mac 上重新扫码登录或改了好友名单后，运行 `npm run deploy:astrbot -- --sync-state` 同步过去。新扫码会产生新的登录，旧副本可能随之失效，所以每次重新登录后都要同步。

AstrBot 只在启动时读取 `mcp_server.json`。改这个文件后需要 `orb -m ubuntu docker restart astrbot`，机器人会离线几十秒；只更新代码时 MCP 子进程下次重启才会换新，可在 AstrBot 面板的 MCP 页里停用再启用 jcc。接入前的原配置备份为 `mcp_server.json.bak-20261216-jcc`。

群聊注意事项：

- 不填参数的查询指默认账号。工具说明要求模型在有人问「我的战绩」或没说查谁时直接查默认账号，群里其他人说「我」也会查到默认账号；想查自己的，报游戏昵称即可。结果里的 `matchedBy` 会标明「默认账号（本人）」。
- 工具结果会完整存进 AstrBot 的会话历史，所以可以接着追问同一局。按当前配置（`unique_session=false`，`max_turns=10`），整个群共用一个会话，只保留最近 10 轮；群里任何人的一次提问算一轮，超出后最早的一轮会被丢掉。数据被挤出去后，工具说明要求模型用结果里的 `game.battleId` 重新取，不会误换成新打的那一局。
- 群里任何人都能借机器人查询公开战绩，也能用 `jcc_friends` 看到登记的好友名单。查询都走同一个 QQ 小号，频繁调用可能触发掌盟风控。
- AstrBot 自带的备份只打包数据库、插件、插件数据和配置等目录，不含 `jcc-mcp`。直接整体备份或复制数据卷时，掌盟会话文件会一起带走。
