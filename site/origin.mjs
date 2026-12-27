import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { originPath, sitePrefix } from './paths.mjs'

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

export function staticSite(directory) {
  const root = directory instanceof URL ? fileURLToPath(directory) : directory
  return async request => {
    const url = new URL(request.url)
    const path = originPath(url.pathname)
    if (!path) return null
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } })
    }
    if (url.pathname === sitePrefix || url.pathname === sitePrefix + '/app') {
      return new Response(null, { status: 308, headers: { location: url.pathname + '/' + url.search } })
    }
    try {
      const body = await readFile(join(root, path.slice(1)))
      return new Response(request.method === 'HEAD' ? null : body, {
        headers: {
          'content-type': types[extname(path)],
          'content-length': String(body.length),
          'cache-control': path.startsWith('/app/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
          'x-content-type-options': 'nosniff',
        },
      })
    } catch (error) {
      if (error.code === 'ENOENT') return new Response(null, { status: 404 })
      throw error
    }
  }
}
