// Проверяет бот на вымышленных оплатах и занятиях, без сети и записи данных.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import { encFields } from '../src/fsrest.js'

const source = new URL('../../gas/bot.gs', import.meta.url)
const botTest = (name, fn) => test(name, { skip: !existsSync(source) && 'локальная копия gas/bot.gs отсутствует' }, fn)
const primary = 'student@example.test'
const alias = 'alias@example.test'
const shared = 'shared@example.test'
const phone = '9000000001'
const today = '2026-12-11'
const asRow = (id, fields) => ({ document: { name: id, fields: encFields(fields) } })
const lessons = [primary, alias, shared].map((studentEmail, i) => asRow('L' + i, { studentEmail, _date: today }))
const groups = [asRow('G1', { _date: today, isPublic: true, studentEmails: [primary] })]
const trainers = [asRow('T1', { name: 'Тренер', assignedStudents: [primary] })]
const payments = {
  columns: ['Email', 'Phone', 'products', 'price', 'paymentid', 'sent'],
  rows: [
    [primary, phone, '4 занятия', 7200, 'pay:test', { d: '2026-12-10T12:00:00Z' }],
    [alias, phone, '', '', '', ''],
    [shared, phone, '', '', '', ''],
    [shared, '9000000002', '', '', '', ''],
  ],
}

function fixture({ snapshotStatus = 200, backend = 'api' } = {}) {
  const calls = []
  const cache = new Map()
  const props = { DATA_BACKEND: backend, PAYMENTS_BACKEND: 'api', API_SERVICE_KEY: 'test-key' }
  const response = (data, status = 200) => ({ getResponseCode: () => status, getContentText: () => JSON.stringify(data) })
  const context = vm.createContext({
    console: { warn() {} },
    CacheService: { getScriptCache: () => ({
      get: key => cache.get(key), put: (key, value) => cache.set(key, value), remove: key => cache.delete(key),
    }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: key => props[key] || null }) },
    ScriptApp: { getOAuthToken: () => 'test-oauth-token' },
    Utilities: { formatDate: () => today },
    UrlFetchApp: { fetch(url, options) {
      calls.push(url)
      const body = options.payload ? JSON.parse(options.payload) : null
      if (url.endsWith('/v1/cabinet/snapshot')) {
        assert.equal(options.headers['X-Service-Key'], 'test-key')
        const selected = body.includePayments ? body.email ? lessons : [] :
          lessons.filter(l => body.emails.includes(l.document.fields.studentEmail.stringValue))
        return response({
          payments: body.includePayments ? payments : null,
          lessons: selected, groups: body.includeGroups ? groups : [], trainers: body.includeTrainers ? trainers : [],
        }, snapshotStatus)
      }
      if (url.includes('/v1/payments/rows')) return response(payments)
      const q = body.structuredQuery
      if (q.from[0].collectionId === 'lessons') {
        return response(lessons.filter(l => l.document.fields.studentEmail.stringValue === q.where.fieldFilter.value.stringValue))
      }
      return response(q.from[0].collectionId === 'trainers' ? trainers : groups)
    } },
  })
  vm.runInContext(readFileSync(source, 'utf8'), context)
  const data = (email = primary) => JSON.parse(JSON.stringify(context._getCabinetData({ email, phone }, today)))
  return { calls, cache, data }
}

botTest('бот запрашивает оплаты и данные одним вызовом, при попадании в кэш — без сети', () => {
  const f = fixture()
  const cold = f.data()
  assert.equal(f.calls.length, 1)
  assert.deepEqual(cold.lessons.map(l => l.id), ['L0', 'L1'])
  assert.equal(cold.trainer.id, 'T1')
  assert.equal(cold.groups[0].id, 'G1')
  assert.equal(f.cache.has('les:' + shared), false)
  assert.deepEqual(f.data(), cold)
  assert.equal(f.calls.length, 1)
  f.cache.delete('les:' + alias)
  assert.deepEqual(f.data(), cold)
  assert.equal(f.calls.length, 2)
})

botTest('неудачный снимок и режим Firebase сохраняют прежний ответ', () => {
  const expected = fixture().data()
  const unavailable = fixture({ snapshotStatus: 503 })
  assert.deepEqual(unavailable.data(), expected)
  assert.equal(unavailable.calls.length, 6)
  const firebase = fixture({ backend: 'firestore' })
  assert.deepEqual(firebase.data(), expected)
  assert.equal(firebase.calls.some(url => url.endsWith('/v1/cabinet/snapshot')), false)
})

botTest('гостю доступны группы, история по пустой почте не загружается', () => {
  const f = fixture()
  const guest = f.data('')
  assert.deepEqual(guest.lessons, [])
  assert.equal(guest.trainer, null)
  assert.equal(guest.groups[0].id, 'G1')
  assert.equal(f.calls.length, 1)
})
