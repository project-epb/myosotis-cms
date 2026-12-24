/** The body a new style page starts with: how to include it, the variables that follow the theme, and nesting. */
export const CSS_TEMPLATE = `/* 引入写法：::include{#本页ID}，写在页面或模板里都行。
   这里的样式只作用于引入它的正文。 */

/* 正文里写 :::div{.card} … ::: 就能用上 */
.card {
  padding: 1em 1.25em;
  border: 1px solid var(--myo-line);
  border-radius: 12px;
  /* --myo-* 变量会自动跟随亮暗主题 */
  background: var(--myo-surface);

  /* 用嵌套把类名收在自己里面，不会和别的样式撞名 */
  .title {
    font-weight: 600;
    /* 自己配色：前一个是亮色主题，后一个是暗色主题 */
    color: light-dark(#a33, #f99);
  }
}
`
