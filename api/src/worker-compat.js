// Сохраняет прежний адрес API для бота, Apps Script и опубликованных ссылок.
import { AuthError, PROVIDERS } from './auth.js'

const SERVER = 'https://ayv.chessupgrade.ru'

export async function forwardRequest(request, env, fetchUpstream = fetch) {
  const legacy = new URL(request.url)
  const target = new URL(SERVER)
  const firestore = /^\/fs\/documents(?:[/:]|$)/.test(legacy.pathname)
  const link = request.method === 'GET' && legacy.pathname.startsWith('/go/')
  target.pathname = firestore || link ? '/v1/legacy' + legacy.pathname : legacy.pathname
  target.search = legacy.search

  // Браузер сам открывает ссылку на сервере, чтобы сохранить IP клиента для статистики.
  if (link) {
    return new Response(null, {
      status: 302,
      headers: { location: target.href, 'cache-control': 'no-store' },
    })
  }

  const upstream = new Request(target, request)
  upstream.headers.delete('host')
  upstream.headers.delete('x-service-key')
  try {
    if (await PROVIDERS.service(request, env)) {
      if (!env.SERVER_SERVICE_KEY) return new Response(null, { status: 503 })
      upstream.headers.set('x-service-key', env.SERVER_SERVICE_KEY)
    }
  } catch (error) {
    if (!(error instanceof AuthError)) throw error
  }
  // Служебные заголовки и тело запроса уходят только на сервер Rep Chess.
  return fetchUpstream(upstream, { redirect: 'manual', cache: 'no-store' })
}

export default {
  fetch(request, env) {
    return forwardRequest(request, env)
  },
}
