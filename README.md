# CC Reminder

一个 Claude Code 桌面伴侣。运行时在屏幕角落显示一只会动的小吉祥物，并提供会话数据看板。

## 功能

- **桌面宠物**：常驻屏幕右下角的 Unicode 像素小人，实时反映 Claude Code 的工作状态
  - 😴 空闲时打盹（Zzz 动画）
  - 🌱 工作时挥锄头（带泥土粒子动画）
  - ❗ 等待用户输入时显示感叹泡
  - ✨ 任务完成时撒花庆祝
- **会话看板**（`http://localhost:3142`）
  - 总会话数 / Token 用量 / 缓存命中率统��
  - 近一年活跃热力图
  - 近 30 天 Token 消耗折线图
  - 每个会话的对话记录、Agent 列表、操作时间线
- **自动配置 Hooks**：首次启动时自动将 hook 写入 `~/.claude/settings.json`，无需手动配置
- **历史数据加载**：启动时扫描 `~/.claude/projects/` 下的 JSONL 文件，自动还原历史会话

## 前置要求

- [Node.js](https://nodejs.org/) 18+
- [Claude Code](https://claude.ai/code) CLI（已安装并使用过至少一次）

## 安装

```bash
git clone https://github.com/YOUR_USERNAME/cc-reminder.git
cd cc-reminder
npm install
```

## 使用

```bash
npm start
```

启动后：

1. 屏幕右下角出现桌面宠物
2. 系统托盘出现紫色圆点图标
3. 双击托盘图标 / 点击宠物，在浏览器打开看板

之后正常使用 Claude Code，宠物会自动响应。

## 项目结构

```
cc-reminder/
├── main.js          # Electron 主进程 + Express 服务器 + Hook 处理
├── preload.js       # Electron 预加载脚本（IPC 桥接）
├── hooks/
│   └── notify.js    # Claude Code Hook 脚本（被 ~/.claude/settings.json 调用）
├── pet/
│   ├── index.html   # 桌面宠物窗口
│   ├── renderer.js  # 宠物动画逻辑
│   └── style.css    # 宠物样式
├── dashboard/
│   ├── index.html   # 看板页面
│   ├── app.js       # 看板前端逻辑
│   └── style.css    # 看板样式
└── data/            # 运行时数据（sessions.json，已 gitignore）
```

## Hook 工作原理

`hooks/notify.js` 被 Claude Code 在每次工具调用前后、任务完成时触发，将 payload 通过 HTTP POST 发送到本地 `localhost:3142/api/hook`，主进程据此更新宠物状态和会话数据。

写入 `~/.claude/settings.json` 的 hook 示例：

```json
{
  "hooks": {
    "PreToolUse":   [{ "hooks": [{ "type": "command", "command": "node \"/path/to/hooks/notify.js\"" }] }],
    "PostToolUse":  [{ "hooks": [{ "type": "command", "command": "node \"/path/to/hooks/notify.js\"" }] }],
    "Stop":         [{ "hooks": [{ "type": "command", "command": "node \"/path/to/hooks/notify.js\"" }] }],
    "SubagentStop": [{ "hooks": [{ "type": "command", "command": "node \"/path/to/hooks/notify.js\"" }] }],
    "Notification": [{ "hooks": [{ "type": "command", "command": "node \"/path/to/hooks/notify.js\"" }] }]
  }
}
```

## License

MIT
