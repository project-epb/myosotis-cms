import { createAuthClient } from 'better-auth/client'
import { passkeyClient } from '@better-auth/passkey/client'
import { oauthProviderClient } from '@better-auth/oauth-provider/client'

/**
 * better-auth's browser client, for what needs its plugins: passkeys (WebAuthn in the browser) and the OAuth
 * provider, which adds the page's signed authorization request to sign-in and consent calls. A response carrying
 * `{ redirect: true, url }` sends the browser on by itself. Everything else goes through api().
 */
export const authClient = createAuthClient({ plugins: [passkeyClient(), oauthProviderClient()] })

/** Signs in as the instance owner on a dev server with DEBUG_ONLY_NOAUTH_LOGIN on; false anywhere else. */
export const devSignIn = async () => import.meta.env.DEV && (await fetch('/api/auth/dev/sign-in', { method: 'POST' })).ok

/** This page was reached from /oauth2/authorize: signing in continues the authorization instead of opening the app. */
export const inOAuthFlow = () => new URLSearchParams(location.search).has('sig')

/** Where to go after signing in: the page to copy that sent the visitor here (`?to=`), else the app. Nothing else is followed. */
export const backTo = () => /^\/copy\/[0-9A-Z]{26}$/.exec(new URLSearchParams(location.search).get('to') ?? '')?.[0] ?? '/'
