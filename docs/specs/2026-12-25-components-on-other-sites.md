# 在别的站点运行组件

## Goal
自己写前端、经 CMS 接口取内容的站点（epb-universe）也能显示 TSX 组件和样式页，做法与 myo 自己的公开站点一致。

## Scope
- In：组件运行时跨域工作；`/api/code`、`/api/query` 允许跨域匿名读取；CMS `styles` 给出可直接使用的 CSS；接入文档。
- Out：组件首帧的服务端渲染（下一步，在 Dynamic Workers 中渲染后随 CMS 接口返回）；跨域站点以登录身份运行组件；工作区全局 CSS。

## Decisions
1. 站点直接从实例加载运行时：`import { mountAll } from '<实例>/myo-components/runtime.js'`。不发 npm 包。
   Why：运行时和它调用的接口随实例一起部署，不会错开版本。
2. 运行时请求接口时，以它自己所在的源为准，不以页面所在的源为准。
   Why：运行时总是由实例提供，它的源就是实例的源，站点不必再配置一次地址。
3. `/api/code`、`/api/query` 一律返回 `Access-Control-Allow-Origin: *`，不允许携带凭据。
   Why：跨域请求不带 cookie，读到的就是匿名访客能读到的，与直接访问公开站点相同；浏览器也不会把带 cookie 的响应交给别的源。
4. 因此组件页、它导入的页面和查询的集合都必须公开。站点自己的 token 只用于服务端，不能交给浏览器。
5. 宿主页面在加载运行时之前设置 `globalThis.__myo`（站点名与地址、正在看的页面、页面链接前缀），换页时更新，并在 `<head>` 放 import map，让 esm.sh 的包共用运行时的 React。与公开站点的做法相同。
6. CMS `styles` 的每一条多一个 `scoped`：编译好的 CSS，用 `@scope` 限定在 `data-myo-css` 列出该样式页 id 的元素内，可直接放进 `<style>`；有语法错误的没有这个字段。`css` 仍是原文。
   Why：编译包含防止样式逃出范围的检查，不该让每个站点各写一份。
   不加级联层：站点自己的样式多半不在层里，不在层里的样式总是压过层里的。

## Acceptance
- 在另一个源的页面上，含 `useState`、`myo:query`、导入其他页面的组件都能显示并交互；`href()` 指向宿主站点的地址。
- 未公开的组件在另一个源上不显示内容，只提示出错；请求不带 cookie。
- 后台、公开站点、分享页、agent 预览中的组件与改动前一致。
