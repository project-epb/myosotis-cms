# 浏览器 TSX 实验

从本目录运行 `bun install --frozen-lockfile` 和 `PORT=57786 bun start`，在本机打开终端输出的地址。省略 PORT 会随机选端口，浏览器存储随来源隔离。编辑器把两个源文件存在 localStorage，恢复示例会覆盖这两份草稿。

1. 点击运行预览，展开卡片。Page 从样例 SDK 读取三条笔记，通过 `myo:components/Card` 导入另一个模块。
2. 修改 Card 的标题，重新运行，观察只有一个模块命中缓存。写入语法错误时保留旧预览，修正后重试。
3. 刷新页面并运行，两份 ESM 都从 IndexedDB 读取。时间从点击算到主线程收到模块，未含 iframe 渲染。

## 边界

Bun 只在启动时打包固定的 React 和 Oxc 依赖，静态资源使用 Brotli。用户代码在浏览器 Worker 内按文件转译，不发往服务端。缓存键包含文件名、源码、选项和 Oxc 版本。Oxc 升级时同步修改 worker.js 中的版本。修改磁盘上的实验文件需重启服务。

预览用 sandbox iframe 和独立的 Blob 模块。每次运行重建模块图，React 状态重置。仅提供固定的导入映射、部分 React 导出及模拟只读查询。没有接入 CMS、网络权限、真正的发布或多租户隔离。仅用可信示例；无限循环等仍可能卡住页面。

## 本机观测

ego lite、回环地址、关闭 HTTP 缓存。最终一次冷启动模块准备 65 ms，刷新命中 2/2 后 8 ms。单独修改 Card 的一次运行约 8 ms。样本不能代表手机或真实网络性能。

- 首次打开下载约 67 KiB（含 React），点击运行另取 Worker 入口 704 B、Oxc JS 55,908 B 和 WASM 1,051,584 B。均为压缩响应体，不含 HTTP 头。
- 刷新命中后仍需要应用和入口 Worker，未下载 Oxc JS 或 WASM。同步转译路径未观察到辅助 Worker 脚本请求。
- WASI 绑定使用共享内存，需要跨源隔离。服务设置 COOP 和 COEP，仅验证过隔离的本机实验页。初始 4000 个 WASM 页对应 250 MiB 线性地址空间，并非实测物理内存。接入主站前需独立验证资源策略和移动端内存。
- 固定版本的 WASI 包依赖 emnapi alpha，与 wasm-runtime 声明的 peer 范围不符。当前锁文件在上述环境可运行。
