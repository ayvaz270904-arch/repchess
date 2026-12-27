import { execFile } from 'node:child_process'
import { access, mkdir, mkdtemp, readFile, readlink, rename, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { sitePath } from './paths.mjs'

const run = promisify(execFile)
const repository = 'https://github.com/ayvaz270904-arch/repchess.git'
const required = ['index.html', 'trainer.html', 'client.html', 'app/index.html', 'sw.js']

export function scheduleSiteSync(directory, { interval = 120_000 } = {}) {
  async function tick() {
    try {
      await syncSite(directory)
    } catch (error) {
      console.error('Не удалось обновить страницы Rep Chess:', error.message)
    } finally {
      setTimeout(tick, interval).unref()
    }
  }
  void tick()
}

export async function syncSite(directory) {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const disabled = join(directory, 'paused')
  if (await exists(disabled)) return
  const current = join(directory, 'current')
  const mirror = join(directory, 'git')
  if (!(await exists(join(mirror, 'HEAD')))) await run('git', ['init', '--bare', mirror])
  const git = (...args) => run('git', ['--git-dir', mirror, ...args], { timeout: 60_000 })
  await git('fetch', '--depth=1', repository, 'refs/heads/main')
  const { stdout } = await git('rev-parse', 'FETCH_HEAD')
  const revision = stdout.trim()
  const previous = await readlink(current).catch(error => {
    if (error.code !== 'ENOENT') throw error
    return ''
  })
  if (previous === revision) return

  const { stdout: tree } = await git('ls-tree', '-rz', revision)
  const files = tree.split('\0').flatMap(entry => {
    const [mode, , , path] = entry.split(/[ \t]/)
    if ((mode === '100644' || mode === '100755') && path && sitePath('/' + path)) return [path]
    return []
  })
  if (!required.every(path => files.includes(path))) throw Error('В сборке отсутствуют обязательные страницы')
  const stage = await mkdtemp(join(directory, 'stage-'))
  try {
    const archive = join(stage, 'pages.tar')
    const pages = join(stage, 'pages')
    await mkdir(pages)
    await git('archive', '--format=tar', '-o', archive, revision, '--', ...files)
    await run('tar', ['-xf', archive, '-C', pages], { timeout: 30_000 })
    const app = await readFile(join(pages, 'app/index.html'), 'utf8')
    const assets = [...app.matchAll(/(?:src|href)="\.\/(assets\/[^"]+)"/g)].map(match => 'app/' + match[1])
    if (!assets.some(path => path.endsWith('.js')) || !assets.every(path => files.includes(path))) {
      throw Error('В сборке кабинета отсутствуют файлы из app/index.html')
    }
    const target = join(directory, revision)
    if (!(await exists(target))) await rename(pages, target)
    const pointer = join(stage, 'current')
    await symlink(revision, pointer)
    if (await exists(disabled)) return
    await rename(pointer, current)
    console.info('Страницы Rep Chess обновлены', revision)
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

async function exists(path) {
  try {
    await access(path)
    return true
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return false
  }
}
