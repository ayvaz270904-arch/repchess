const pages = new Set([
  '/index.html',
  '/trainer.html',
  '/client.html',
  '/app/index.html',
  '/certificate.html',
])

const shared = new Set([
  '/datalayer.js',
  '/lesson-balance.js',
  '/sw.js',
  '/manifest-crm.json',
  '/manifest-trainer.json',
  '/icon.svg',
  '/mascot-queen.svg',
  '/mascot-queen-line.png',
])

const appAsset = /^\/app\/assets\/[A-Za-z0-9_-]+\.(?:css|js|png|svg|woff2?)$/
const font = /^\/fonts\/[A-Za-z0-9_-]+\.woff2$/

export const sitePrefix = '/v1/repchess'

export function sitePath(pathname) {
  if (pathname === '/app' || pathname === '/app/') return '/app/index.html'
  if (pages.has(pathname) || shared.has(pathname) || appAsset.test(pathname) || font.test(pathname)) return pathname
  return null
}

export function originPath(pathname) {
  if (pathname === sitePrefix || pathname === sitePrefix + '/') return '/index.html'
  if (pathname.startsWith(sitePrefix + '/')) return sitePath(pathname.slice(sitePrefix.length))
  return null
}
