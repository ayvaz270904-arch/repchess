import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const release = process.argv[2]
if (!release) throw Error('Укажи каталог серверного выпуска')

function replaceOnce(source, previous, next) {
  if (source.split(previous).length !== 2) throw Error('Изменилась точка подключения на сервере')
  return source.replace(previous, next)
}

const entry = resolve(release, 'api/src/node.js')
const cabinet = resolve(release, 'api/src/cabinet-web-route.js')
const [entrySource, cabinetSource] = await Promise.all([readFile(entry, 'utf8'), readFile(cabinet, 'utf8')])

const legacyCabinet = "'https://repchess.ayvaz-270904.workers.dev/app/index.html'"
if (!entrySource.includes(legacyCabinet)) throw Error('Адрес кабинета в боте изменился')

const startServer = 'const server = createNodeServer(publicUrl.origin, requestEnv, deps)'
const nextEntry = replaceOnce(entrySource.replaceAll(legacyCabinet, "(publicUrl.origin+'/v1/repchess/app/index.html')"), startServer,
  `const {staticSite}=await import('../../site/origin.mjs')
const {scheduleSiteSync}=await import('../../site/sync.mjs')
const {homedir}=await import('node:os')
const {join}=await import('node:path')
const siteDeploy=join(homedir(),'repchess-stage-service','pages-deploy')
const serveSite=staticSite(join(siteDeploy,'current'))
const serveSiteSnapshot=staticSite(new URL('../../site-public/',import.meta.url))
scheduleSiteSync(siteDeploy)
const previousPilotRoute=deps.pilotRoute
deps.pilotRoute=async request=>await (async () => {
  const result=await serveSite(request)
  return result?.status===404 ? await serveSiteSnapshot(request) : result
})() ?? await previousPilotRoute?.(request)
${startServer}`)

const legacyOriginCheck = "    if (url.search || request.headers.get('origin')!==origin) return new Response(null,{status:403})\n"
  + "    const cors = {'access-control-allow-origin':origin,vary:'Origin','cache-control':'no-store'}"
const nextCabinet = replaceOnce(cabinetSource, legacyOriginCheck,
  "    const requestOrigin=request.headers.get('origin')\n"
  + "    if (url.search || (requestOrigin!==origin && requestOrigin!==serverOrigin)) return new Response(null,{status:403})\n"
  + "    const cors = {'access-control-allow-origin':requestOrigin,vary:'Origin','cache-control':'no-store'}")

await Promise.all([writeFile(entry, nextEntry), writeFile(cabinet, nextCabinet)])
