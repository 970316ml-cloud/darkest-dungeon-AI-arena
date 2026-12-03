# 城镇 MCP 客户端

客户端按庄园、英雄 GUID 和设施 ID 读取及操作城镇。远征规划器根据任务、预算、治疗需求和实时库存安排编队与采购，也可以处理高压力英雄的休整和训练。Windows 管道客户端、MCP 工具和离线测试均在本分支。连接游戏需要由对应版本的游戏进程提供兼容的城镇服务端；本分支不分发该组件。

## 在干净检出中验证

使用 Node.js 22 或更新版本。在仓库根目录运行：

~~~sh
node --test test/town-native-entry.test.mjs test/town-native-receipts.test.mjs test/town-expedition-training.test.mjs
node tools/run-town-expedition.mjs --help
~~~

入口测试启动实际的 stdio MCP。它在系统临时目录创建合成庄园，按 GUID 调位，从独立观察中读回四格，并按原编号查询回执。离线契约进程明确返回 `source:"contract-peer", live:false`。规划器的测试覆盖结算、补员、技能与装备预算、补给短缺及再次启程。

Windows 下使用 .NET 8 SDK 构建管道客户端并测试传输：

~~~powershell
dotnet build town-host/TownHost.csproj -c Release -o town-host/bin/verified
node --test test/town-pipe.test.mjs
~~~

## 连接已运行的城镇服务端

将 [示例配置](config.town-native.example.json) 复制为 `config.town-local.json`。按本机安装填写 `game_root`、`save_dir`、目标程序指纹与实际游戏 PID。相对路径以配置文件所在目录为准。示例采用 Steam win64 的隔离测试槽 `Darkest/profile_8`。在隔离存档目录写入 `.town-offline-copy.json`，其中 `copy_id` 与配置一致，`game_root` 填写测试安装的绝对路径。服务端须在状态中独立报告相同绑定。示例中的 PID 为 0，使用前必须替换。

~~~powershell
$env:DD_MCP_CONFIG = (Resolve-Path ./config.town-local.json).Path
node src/server.mjs
~~~

MCP 客户端通过标准输入输出连接上述命令。显式设置 `town_backend:"native"` 会注册城镇工具并停用后台战斗监控。默认配置保留上游工具。

| 工具 | 使用方式 |
|---|---|
| `dd_town_observe` | 传 `{"source":"live","include_available_actions":true}`，读取庄园、载入代次、当前场景、名册、钱包、队伍与本次可用动作。 |
| `dd_town_run` | 每次传一项语义动作、最新 `state_token` 和唯一 `run_id`。默认预览；`execute:true` 提交。席位 1 在前排。 |
| `dd_town_native_receipt` | 将 `run_id` 原值作为 `operation_id` 查单。已派发而回包丢失时，查询同一编号。 |

编队示例需要替换为当前名册返回的 GUID 和状态令牌：

~~~json
{
  "backend": "game_command",
  "execute": false,
  "run_id": "prepare-party-01",
  "state_token": "<当前观测令牌>",
  "steps": [{"action":"party","hero":"<英雄 GUID>","slot":2}]
}
~~~

## 远征目标

将目标写入 `goal.json`。例如，选择当前任务板中的遗迹任务，保留 1,000 金币，并从现有物资开始补足目标数量：

~~~json
{
  "dungeon": "crypts",
  "min_gold": 1000,
  "supplies": [
    {"type":"provision","id":"","quantity":8},
    {"type":"supply","id":"torch","quantity":4}
  ]
}
~~~

~~~sh
node tools/run-town-expedition.mjs config.town-local.json goal.json --execute
node tools/run-town-expedition.mjs config.town-local.json --receipt <operation-id>
~~~

## 实机覆盖

搭配单独的游戏侧实现，本地曾在 Steam win64 完成任务胜利、返镇、事件与马车招募、编队、采购和再次出征，并在 NoSteam win64 验证 GUID 调位与独立读回。走廊移动要求游戏窗口保持焦点，实测中曾有英雄在战斗中阵亡。本分支的离线测试可独立复现客户端行为。
