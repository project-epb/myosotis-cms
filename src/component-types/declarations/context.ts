// What `myo:context` looks like to component authors. The type environment reads this file as text and nothing imports it
// at run time. Kept true to src/components/myo-context.ts by check.ts, and in step with docs/syntax/tsx.md.

/** 一个页面的信息。页面不存在、无权查看或没有给 ID 时，`id` 为空字符串，`properties` 为 `{}`。 */
export interface Page {
  /** 页面 ID；空字符串表示没有读到这个页面 */
  id: string
  title: string
  /** 路径别名，没有时为 `null` */
  slug: string | null
  /** 图标，未设置时为 `null` */
  icon: { type: 'emoji', value: string } | { type: 'image', url: string } | null
  /** 封面图地址，未设置时为 `null` */
  cover: string | null
  /** 摘要，未设置时为 `null` */
  description: string | null
  kind: 'page' | 'collection'
  contentModel: 'markdown' | 'tsx' | 'css' | 'canvas' | 'slides'
  /** 创建时间，毫秒级时间戳 */
  createdAt: number
  /** 最后修改时间，毫秒级时间戳 */
  updatedAt: number
  /**
   * 页面的属性，按属性名取值。没有填写的属性不会出现，解构时请给默认值。
   *
   * 文本与链接为字符串，数字为 `number`，勾选为 `true` / `false`，单选为选项名，多选为选项名数组，
   * 日期为 `{ start, end? }`，关联为 `[{ id, title, slug }]`，文件为 `[{ id, url, name, mime, size }]`。
   */
  properties: Record<string, any>
}

/** 站点信息 */
export declare const site: {
  /** 站点名称 */
  name: string
  /** 站点地址 */
  url: string
}

/** 读者正在看的页面。组件被层层嵌入时，指最外层的那个页面。 */
export declare function useViewingPage(): Page

type Id = string | null | undefined

// Not two overloads: a property's value is `any`, for which TypeScript takes the first, and `usePage(好友.map(p => p.id))`
// would be one page. What `any` gives has the members of both.
/**
 * 读取指定页面；传入 ID 数组则同时读取多个，按传入的顺序返回数组。
 * 加载期间组件自动显示占位，不需要判断 loading。
 */
export declare function usePage<T extends Id | Id[]>(id: T): 0 extends 1 & T ? Page & Page[] : T extends unknown[] ? Page[] : Page

/** 指向某个页面的链接地址，自动适配后台、公开站点与分享页。 */
export declare function href(id: string): string
