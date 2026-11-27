# v0.5.1：窗口查询与 0×0 错误修复

旧实现直接读取 Process.MainWindowHandle，没有检查 GetClientRect 或 ClientToScreen 是否成功。句柄未找到、桌面隔离或 API 失败时，零初始化 RECT 被误报为真实 0×0 尺寸。

本版新增 native/Window.cs、WindowPolicy.cs，默认 Helper 为 native/bin-v11/DDNative.dll，继续由 dotnet 托管。桥接 DLL、ABI、游戏 EXE 和内存布局没有修改。

## 行为变化

- 每次通过 EnumWindows 重新枚举当前桌面，用目标 PID、可见无 owner 的 SDL_app 窗口确认身份。排除同名程序、其他进程窗口、隐藏窗口和对话框；多个候选时拒绝猜测。
- 检查窗口线程、客户区读取和屏幕坐标转换。成功返回 window.valid=true、status=ok、实际尺寸、句柄、线程、窗口类、最小化/前台状态与会话/桌面上下文。
- 失败返回 window.valid=false、status=unavailable、尺寸和位置为 null，附 error.code、message、win32_error。不同会话、无可见游戏窗口、枚举失败、客户区失败、窗口变化和空客户区分别报告，不再返回貌似有效的 0×0。
- 读取、桥接和输入检查统一使用同一套窗口发现与身份复核。不可用或最小化窗口在派发之前拒绝；即便技能不使用坐标，也不能绕过窗口验证。
- 前台检查按实际游戏窗口句柄判断，避免把同进程的弹窗当作游戏前台。
- dd_status 新增 native_helper.path/host，便于确认客户端实际运行了哪一版 Helper。Info 和内存读取可在窗口不可用时继续提供进程/内存信息；这不授予操作许可。

## 验证

在当前正常交互桌面只读验证：PID 30448，窗口类 SDL_app，客户区 2560×1440，Helper 与游戏同为 Session 10、WinSta0\\Default。实时内存快照成功。

只读桥接探测返回 BRIDGE_NOT_ATTACHED；没有为测试注入或启用桥接。校验过程中仅调用 processes、info、read、bridge_probe；没有发送任何点击、按键、技能、补给或移动，也没有切换焦点/桌面。派发保护文件内容未变化。

C# Release 构建无警告/错误；116 项测试通过。新增原生窗口选择策略测试及 JS 侧不可用、空客户区、最小化窗口在占用 token/派发前拒绝的检查。测试的输入调用均为模拟对象，未操作实际游戏。

## 使用

重连 MCP。mcp.example.json 已更新，若客户端显式设置 DD_NATIVE_EXE，改为 native/bin-v11/DDNative.dll；DD_NATIVE_HOST 仍为 C:/Program Files/dotnet/dotnet.exe。

真实的会话或桌面隔离不能通过填写固定分辨率解决，也不会通过枚举强行跨越隔离。本版会明确报告该环境限制，应将 MCP 和游戏运行在同一个正常交互桌面。无需重启游戏，不要为此清空账本或派发保护。
