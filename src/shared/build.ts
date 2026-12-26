/**
 * The build that produced this bundle: the page and the Worker are built together, so a page can tell it
 * outlived a deploy. 'dev' (the dev server) is never compared.
 */
export const BUILD: string = import.meta.env.BUILD_VERSION ?? 'dev'

/** When it was built; 0 on the dev server. */
export const BUILD_TIME: number = import.meta.env.BUILD_TIME ?? 0

/** Names the build that served an API response. */
export const BUILD_HEADER = 'x-myo-build'
