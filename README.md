# DECKO — 丝绒俱乐部 (Online Multiplayer)

基于扑克与牌库构筑（Deck-building）机制的开源多人联机 Web 桌游，采用服务端权威状态、确定性事件驱动规则引擎与零信任暗牌视角裁剪架构。

## 架构总览

- `packages/shared`：前后端共享领域类型、Zod 网络协议契约与常量。
- `packages/engine`：无 UI/网络依赖的纯 TypeScript 确定性规则引擎、6 大触发钩子管线（`DEAL / RAISE / CALL / BURN / FOLD / BUY`）、通用牌型计算器与防透视视角裁剪器。
- `apps/server`：Node.js + WebSocket 权威房间服。
- `apps/web`：React 19 + Vite + Tailwind CSS v4，「丝绒俱乐部 · Neo-Classic Casino」视觉设计系统与前端牌桌。

## 新手游戏说明书

- 离线图文说明书：[docs/manual.html](docs/manual.html)（直接用浏览器打开即可阅读）
- 游戏内随时翻阅：启动前端后点击顶部「新手说明书 / 规则说明」按钮即可在弹窗内随时查看，不影响当前牌局连接。

## 快速开始

```bash
npm install
npm run dev:web
```

## 质量门禁

```bash
npm run typecheck
npm run lint
npm run test
npm run build
```

## 开源协议

MIT License
