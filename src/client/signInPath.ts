const LOGIN = '/login'

/** The sign-in page, told in `?to=` to come back to `here`, the page open now. */
export function loginPath(here: Pick<Location, 'pathname' | 'search' | 'hash'> = location) {
  const to = here.pathname + here.search + here.hash
  return to === '/' || here.pathname === LOGIN ? LOGIN : `${LOGIN}?to=${encodeURIComponent(to)}`
}

/** Where to go after signing in: the address in `?to=`, else the app. Anyone can write that link, so it never leaves this site. */
export function backTo({ search, origin }: Pick<Location, 'search' | 'origin'> = location) {
  const to = new URLSearchParams(search).get('to')
  if (!to?.startsWith('/') || !URL.canParse(to, origin)) return '/'
  const url = new URL(to, origin)
  // `/.//other.site` is of this origin, but its path alone reads as another site.
  return url.origin === origin && !url.pathname.startsWith('//') && url.pathname !== LOGIN ? url.pathname + url.search + url.hash : '/'
}
