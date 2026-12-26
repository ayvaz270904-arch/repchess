import assert from 'node:assert/strict'
import test from 'node:test'
import { forwardRequest } from '../src/worker-compat.js'

const env = { SERVICE_KEY: 'legacy-test-key', SERVER_SERVICE_KEY: 'server-test-key' }

test('прежний адрес сохраняет запрос Apps Script и отказ сервера', async () => {
  const request = new Request('https://old.example/fs/documents/lessons/id?currentDocument.exists=true', {
    method: 'PATCH',
    headers: { 'x-service-key': env.SERVICE_KEY, 'content-type': 'application/json' },
    body: '{"fields":{}}',
  })
  let calls = 0
  const result = await forwardRequest(request, env, async (upstream, options) => {
    calls++
    assert.equal(upstream.url, 'https://ayv.chessupgrade.ru/v1/legacy/fs/documents/lessons/id?currentDocument.exists=true')
    assert.equal(upstream.method, 'PATCH')
    assert.equal(upstream.headers.get('x-service-key'), env.SERVER_SERVICE_KEY)
    assert.equal(await upstream.text(), '{"fields":{}}')
    assert.deepEqual(options, { redirect: 'manual', cache: 'no-store' })
    return new Response('unavailable', { status: 503 })
  })
  assert.equal(result.status, 503)
  assert.equal(calls, 1)
})

test('прежняя ссылка передаёт браузеру серверный адрес с меткой источника', async () => {
  const request = new Request('https://old.example/go/example_261226')
  const result = await forwardRequest(request, env, () => assert.fail('браузер должен сам перейти по ссылке'))
  assert.equal(result.status, 302)
  assert.equal(result.headers.get('location'), 'https://ayv.chessupgrade.ru/v1/legacy/go/example_261226')
})

test('Worker передаёт токен Firebase и убирает неподтверждённый служебный ключ', async () => {
  const request = new Request('https://old.example/v1/query', {
    headers: { authorization: 'Bearer example', 'x-service-key': 'wrong-key' },
  })
  await forwardRequest(request, env, upstream => {
    assert.equal(upstream.headers.get('authorization'), 'Bearer example')
    assert.equal(upstream.headers.get('x-service-key'), null)
    return new Response(null, { status: 204 })
  })
})

test('Worker возвращает 503, если ключ сервера ещё не установлен', async () => {
  const request = new Request('https://old.example/v1/cabinet/snapshot', {
    headers: { 'x-service-key': env.SERVICE_KEY },
  })
  const result = await forwardRequest(request, { SERVICE_KEY: env.SERVICE_KEY }, () => assert.fail('нет ключа сервера'))
  assert.equal(result.status, 503)
})
