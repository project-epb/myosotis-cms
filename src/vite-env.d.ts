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
