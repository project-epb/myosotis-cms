// What `myo:query` looks like to component authors. The type environment reads this file as text and nothing imports it
// at run time. Kept true to src/components/query.ts by check.ts, and in step with docs/syntax/tsx.md.

/** 集合中的一行，也就是集合里的一个页面 */
export interface Row {
  /** 页面 ID */
  id: string
  title: string
  /** 路径别名，没有时为 `null` */
  slug: string | null
  /** 创建时间，毫秒级时间戳 */
  createdAt: number
  /** 最后修改时间，毫秒级时间戳 */
  updatedAt: number
  /** 正文里不重复的图片张数 */
  images: number
  /** 图标，未设置时为 `null` */
  icon: { type: 'emoji', value: string } | { type: 'image', url: string } | null
  /** 封面图地址，未设置时为 `null` */
  cover: string | null
  /** 正文里第一张图片的地址，没有合适的图片时是第一段视频的封面，都没有时为 `null` */
  bodyImage: string | null
  /** 这一行的属性，按属性名取值；没有填写的属性不会出现。取值形式与 `useViewingPage()` 的 `properties` 相同。 */
  properties: Record<string, any>
}

export interface Result {
  /** 符合条件的总行数，不受 `limit` 影响 */
  total: number
  /** 这次取到的行 */
  rows: Row[]
}

/** 一次集合查询。每个方法都返回新的查询，原来的不变；`await` 它得到结果。 */
export interface Query extends PromiseLike<Result> {
  /** 从已保存的视图开始：沿用视图的筛选；没有调用 `sort()` 时也沿用它的排序。 */
  view(id: string): Query
  /**
   * 添加一个筛选条件，多个条件需同时满足。同一个属性满足几个值之一即可时，把这些值写成数组：`.where('状态', 'is', ['草稿', '待审'])`。
   * @param property 属性名，或 `title`、`images`（图片数）
   * @param op `is` 等于、`is_not` 不等于、`contains` 包含、`empty` 为空、`not_empty` 不为空、`gt` 大于、`lt` 小于
   * @param value 要比较的值；`empty` 和 `not_empty` 不需要。`is`、`contains` 给数组时满足其中任意一个即可，`is_not` 给数组时一个都不能是；最多 100 个，空数组等于没有这个条件
   */
  where(property: string, op: 'is' | 'is_not' | 'contains' | 'empty' | 'not_empty' | 'gt' | 'lt', value?: unknown): Query
  /**
   * 添加一个排序，先添加的优先。
   * @param property 属性名，或 `title`、`created`、`updated`、`images`
   * @param direction `asc` 升序（默认）、`desc` 降序
   */
  sort(property: string, direction?: 'asc' | 'desc'): Query
  /** 最多取几行：1–50，默认 10 */
  limit(n: number): Query
  /** 跳过前几行 */
  offset(n: number): Query
}

/** 查询一个集合，如 `query('<集合 ID>').where('状态', 'is', '已发布').limit(5)`。 */
export declare function query(collection: string): Query

/** 在组件里使用查询结果；查询条件变化时重新读取。传入 `null` 则不查询。 */
export declare function useQuery(q: Query | null | undefined): {
  /** 查询结果，还没有读到时为 `undefined` */
  data?: Result
  /** 查询失败的原因 */
  error?: Error
  loading: boolean
}
