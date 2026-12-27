import { sitePath, sitePrefix } from './paths.mjs'

const origin = 'https://ayv.chessupgrade.ru'

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const path = sitePath(url.pathname)
    if (!path) return env.ASSETS.fetch(request)
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } })
    }
    if (url.pathname === '/app') {
      return new Response(null, { status: 308, headers: { location: '/app/' + url.search } })
    }
    return fetch(origin + sitePrefix + path, { method: request.method, redirect: 'manual' })
  },
}
