/**
 * The build that produced this bundle: the page and the Worker are built together, so a page can tell it
 * outlived a deploy. 'dev' (the dev server) is never compared.
 */
export const BUILD: string = import.meta.env.BUILD_VERSION ?? 'dev'

/** Names the build that served an API response. */
export const BUILD_HEADER = 'x-myo-build'
