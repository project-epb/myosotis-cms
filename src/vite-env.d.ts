interface ImportMetaEnv {
  /** Set by vite.config.ts at build time; absent on the dev server. */
  readonly BUILD_VERSION?: string
  readonly BUILD_TIME?: number
}

/** src/site/page.ts, bundled (vite.config.ts). */
declare module 'virtual:myo-site-script' {
  const script: string
  export default script
}

/** Declaration files for src/component-types/checker.ts, by the paths EnvironmentOptions names (vite.config.ts). */
declare module 'virtual:myo-type-libraries' {
  export const libraries: Record<string, string>
}

/** The icons to choose from (vite.config.ts). */
declare module 'virtual:myo-icons' {
  const groups: import('./client/ui/icons/icons').IconGroup[]
  export default groups
}
