# 进程内桥接：技能与目标 ID 调用

`MCP → 原生辅助程序 → 本地命名管道 → 游戏窗口线程`。普通技能按英雄、技能和目标 ID 执行游戏自身方法，不发送键鼠事件。补给、移动与 Boss 牺牲仍使用内部 SDL 输入事件。

当前 ABI 9，DLL 为 `native/bridge-bin/DDMCPBridge-v9.dll`，管道为 `DDMCP.Bridge.v9.<PID>`，C# 辅助程序为 `native/bin-v10/DDNative.exe`。完整校准和限制见 [v0.4.0 说明](../../UPDATE-v0.4.0.md)。

## 构建

TinyCC 0.9.27 win64 来自 `https://download.savannah.gnu.org/releases/tinycc/tcc-0.9.27-win64-bin.zip`，ZIP SHA256 为 `34a721949a2583fdff725312da092fa0f5f1f284b702e6f811c6954714faabb2`。解压至 `vendor/tinycc/`，编译器应位于 `vendor/tinycc/tcc/tcc.exe`。

```powershell
npm run build:bridge
npm run build:native
```

Windows 会锁定已加载 DLL；重建同名 DLL 前退出游戏，或开发时采用新 ABI、文件名和管道并先解除旧钩子。停用不卸载 DLL。构建脚本生成 manifest，EXE、DLL 哈希及 ABI 必须与校准配置一致。

## 生命周期与能力

```powershell
node src/cli.mjs bridge-attach
node src/cli.mjs bridge-status
node src/cli.mjs bridge-detach
```

对应 MCP 工具为 `dd_bridge_attach`、`dd_bridge_status`、`dd_bridge_detach`。`ready` 表示线程/管道/钩子可用；`semantic_skill_selection` 和 `semantic_target_confirmation` 表示 ID 能力，二者都有时 `semantic_actions:true`。校准状态另见 `input_calibrated`、`semantic_selection_calibrated`、`semantic_target_calibrated`。

默认启用 `sdl_bridge`，普通技能的两个 backend 均为 `game_command`。`bridge_auto_attach:true` 仅在桥接缺失或已解除时，于实际操作前加载/启用；只读状态不会触发注入。显式 detach 后，同一 MCP 会话需显式 attach 才能恢复。

加载仅接受项目固定 DLL，先验证 manifest 和 EXE。加载器线程只执行系统 LoadLibraryW；所有技能/目标调用在已经核对的游戏窗口线程执行。管道客户端核对实际服务端 PID。原始 SDL 事件照常处理，无任意地址调用、任意 DLL 加载或通用内存写接口。

## 内部方法（仅适用已固定的 EXE）

GameRoot 指针槽 RVA `0x118e2c8`，SDL_PollEvent IAT 槽 RVA `0xc72a38`。

- 技能数量/解析：`0x5d3fb0`、`0x5d40b0`。
- Hero 技能选择：`0x5cdf70`；施放站位例外：`0x47ca20`；技能条件：`0x5b23d0`。不再写 UI 待选索引字段。
- 合法候选：`0x5aa8c0`，包含实时施放/目标站位和游戏规则。
- 友方/敌方目标构造：`0x5ab6d0`、`0x5abae0`；游戏 vector 赋值/释放：`0x477120`、`0x233de0`。
- UI 预览与确认回调：`0x76c730`、`0x77f1a0`。确认前要求阶段 30，接受后核对阶段 31；后续游戏逻辑自然执行技能。

`target-profile.h` 固定上述方法入口字节签名，辅助程序另外核对完整 EXE 哈希。只查询候选时释放游戏分配的 vector，不提交确认；确认时沿用游戏的目标构造和内存管理。回执目标 ID 是提交对象/锚点，不代表所有实际效果接受者。

内部命令 `select_skill`、`query_targets`、`confirm_target` 只接受固定语义字段；后两者要求独立的 target 校准标记。没有新增公开 MCP 工具，普通调用仍为 `dd_act`。

## 失败与结果

版本、线程、行动者、所选技能、目标合法性或技能条件不匹配即拒绝。队列超时取消，不回退 SendInput，不自动重放，不自动补目标。已发生输入按下时，恢复后先释放再允许新请求。解除时恢复原 IAT 入口，DLL 保留至游戏退出。

确认回调接受只代表提交，Engine 仍等待行动推进与对应日志。普通技能无需固定分辨率/坐标，但要求有效窗口与游戏前台；SDL 点击/按键路径仍校验配置尺寸，点击后发送游戏内中心停鼠事件，不移动 OS 光标。事件时间戳使用 SDL_GetTicks，超时使用系统单调时钟。


v0.4.3 行动者检查不再要求 Actor+0x95 为 1；要求当前选中 Hero 与 BattleActor 指针一致，vtable、双重 GUID、阶段和根指针重复校验通过。读取端另核对剩余 initiative、实时站位、日志阶段与 HeroActOut。内部 query_owner（op 9）在窗口线程执行相同检查，只返回身份/阶段/旧字节，不产生事件或选择技能。详情见 [行动者修复](../../UPDATE-v0.4.3.md)。


v0.5.0 适配当前新 EXE，审核布局和函数签名保存在 exe-profile.json。私有 query_skill_targets（op 10）只读取装备技能、条件与候选目标，不选技能或确认目标；用于在不消耗回合的情况下验证新版本。详见 [版本适配说明](../../UPDATE-v0.5.0.md)。
