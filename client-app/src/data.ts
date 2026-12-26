import { retrieveRawInitData, popup } from '@telegram-apps/sdk-react'
import { APP_BUILD } from './config'
import type { Cabinet, IndivSlots, Profile } from './types'
import { adapt, type RawCabinet, type RawSlots } from './adapt'
import { MOCK_CABINET, MOCK_CABINET_EMPTY } from './mock/cabinet'
import { MOCK_SLOTS } from './mock/slots'

// В dev подпись initData поддельная — реальный GAS вернул бы auth. Поэтому в dev отдаём мок,
// в проде (внутри Telegram) — реальные запросы к тому же бэкенду, что и старый client.html.
const DEV = import.meta.env.DEV
// Изолированная проверка переноса. Приложение не меняет данные в GAS и не
// сохраняет ответы из копии базы на устройстве ученика.
const TEST_BOOKING = import.meta.env.MODE === 'owner-booking' || import.meta.env.MODE === 'booking-fixture'
const PREVIEW = import.meta.env.MODE === 'server-preview' || TEST_BOOKING
const CABINET_SERVER = 'https://ayv.chessupgrade.ru/v1/telegram/cabinet/'
const CABINET_BOOKING = new Set(['bookIndiv', 'cancelIndiv', 'joinGroup', 'leaveGroup'])
let rejectedCabinetSession = ''

export class ApiError extends Error {
  code: string
  constructor(code: string) {
    super(code)
    this.code = code
  }
}

export type ActionResult = { ok: true } | { ok: false; error?: string; need?: string }
export type SaveResult = { ok: true; emailPending?: boolean; promoGranted?: boolean } | { ok: false; error?: string }
type LessonFeedbackResult = { ok: true; lessonFeedbackEnabled: boolean } | { ok: false; error?: string }
export type CertResult = { ok: true; label?: string } | { ok: false; error?: string }
export type ClaimResult = { ok: true; pending?: boolean; phone?: string } | { ok: false; error?: string }

function rawInitData(): string {
  try {
    return retrieveRawInitData() || ''
  } catch {
    return ''
  }
}

function cabinetRequest(route: string, body: Record<string, string>, timeout: number): Promise<Response> {
  return fetch(CABINET_SERVER + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  })
}

async function cabinetRead<T>(route: string, initData: string, timeout: number): Promise<T | undefined> {
  if (!initData || rejectedCabinetSession === initData) throw new ApiError('auth')
  try {
    const response = await cabinetRequest(route, { initData }, timeout)
    if (response.status === 401) {
      rejectedCabinetSession = initData
      throw new ApiError('auth')
    }
    if (!response.ok) return
    const result = await response.json()
    if (result?.error === 'not_linked') throw new ApiError('not_linked')
    if (result?.ok !== true && !(route === 'indivSlots' && result?.error === 'no_trainer')) return
    return result as T
  } catch (error) {
    if (error instanceof ApiError) throw error
  }
}

async function nativePreferences<T>(params: URLSearchParams, initData: string): Promise<T> {
  const fields = Object.fromEntries(params)
  const action = fields.action
  delete fields.action
  if (action === 'subscriptions') fields.scope = 'subscriptions'
  try {
    const response = await cabinetRequest('setLessonFeedback', { initData, ...fields }, 15000)
    const result = await response.json()
    if (!response.ok) throw new ApiError(result?.error || 'server')
    return result as T
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new ApiError('network')
  }
}

async function api<T = unknown>(params: string): Promise<T> {
  const act = (/(?:^|&)action=([^&]*)/.exec(params) || [])[1] || 'load'
  if (!PREVIEW) {
    const initData = rawInitData()
    if (!initData) throw new ApiError('auth')
    if (act === 'subscriptions' || act === 'setLessonFeedback') {
      return nativePreferences<T>(new URLSearchParams(params), initData)
    }
    if (act === 'saveProfile') {
      const fields = new URLSearchParams(params)
      fields.delete('action')
      try {
        const response = await cabinetRequest(act, { ...Object.fromEntries(fields), initData }, 15000)
        return await response.json() as T
      } catch {
        throw new ApiError('network')
      }
    }
    const booking = CABINET_BOOKING.has(act)
    if (booking || act === 'redeemCert') {
      const fields = new URLSearchParams(params)
      fields.delete('action')
      const body = { ...Object.fromEntries(fields), initData, ...(booking ? { requestId: crypto.randomUUID() } : {}) }
      const send = async () => {
        const response = await cabinetRequest(act, body, 15000)
        if (response.status >= 500) throw new ApiError('server')
        return await response.json() as T
      }
      try {
        return await send().catch(send)
      } catch {
        throw new ApiError('server')
      }
    }
    const readRoute = !params ? 'cabinet' : params === 'action=indivSlots' ? 'indivSlots' : ''
    if (readRoute) {
      const result = await cabinetRead<T>(readRoute, initData, 1800) ?? await cabinetRead<T>(readRoute, initData, 6500)
      if (result !== undefined) return result
      throw new ApiError('server')
    }
    throw new ApiError('server')
  }
  let res: Response
  try {
    const fields = new URLSearchParams(params)
    const route = fields.get('action') || 'cabinet'
    const write = route !== 'cabinet' && route !== 'indivSlots'
    const profile = import.meta.env.MODE === 'owner-booking' && ['saveProfile', 'setLessonFeedback', 'redeemCert'].includes(route)
    if (write && !profile && (!TEST_BOOKING || !['joinGroup', 'leaveGroup', 'bookIndiv', 'cancelIndiv'].includes(route))) {
      return { ok: false, error: 'read_only' } as T
    }
    fields.delete('action')
    const body = JSON.stringify({
      ...Object.fromEntries(fields), initData: rawInitData(),
      ...(write && !profile ? { requestId: crypto.randomUUID() } : {}),
    })
    const send = () => fetch('/v1/repchess-preview/' + route, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      // Для POST нужен Origin сайта. В Referer не передаём путь и параметры.
      cache: 'no-store', redirect: 'error', credentials: 'omit', referrerPolicy: 'strict-origin',
      body, signal: AbortSignal.timeout(15000),
    })
    // При потере ответа повторяем тот же запрос с прежним идентификатором.
    res = write && !profile ? await send().catch(send) : await send()
  } catch {
    trackError('api', act + ':network')
    throw new ApiError('network')
  }
  try {
    return (await res.json()) as T
  } catch {
    trackError('api', act + ':server:HTTP ' + res.status)
    throw new ApiError('server')
  }
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms))

// ── Кэш кабинета (stale-while-revalidate) ──
// GAS отвечает медленно (~2с+ оверхед Apps Script). Чтобы повторное открытие было
// мгновенным, показываем последний известный кабинет из localStorage, а свежий грузим в фоне.
// Ключ по id пользователя — чтобы на общем устройстве не показать чужой баланс.
function userKey(): string {
  try {
    const u = new URLSearchParams(rawInitData()).get('user')
    if (u) {
      const id = JSON.parse(u).id
      if (id) return String(id)
    }
  } catch {
    /* noop */
  }
  return 'anon'
}

// Фото профиля из Telegram (если пользователь его открыл боту) — иначе '' и покажем маскот.
export function userPhoto(): string {
  try {
    const u = new URLSearchParams(rawInitData()).get('user')
    if (u) {
      const p = JSON.parse(u).photo_url
      if (p) return String(p)
    }
  } catch {
    /* noop */
  }
  return ''
}

function cabinetCacheKey(): string {
  return 'rc_cabinet_v1_' + userKey()
}

export function getCachedCabinet(): Cabinet | null {
  if (PREVIEW) return null
  try {
    const s = localStorage.getItem(cabinetCacheKey())
    return s ? (JSON.parse(s) as Cabinet) : null
  } catch {
    return null
  }
}

function saveCabinetCache(c: Cabinet): void {
  if (PREVIEW) return
  try {
    localStorage.setItem(cabinetCacheKey(), JSON.stringify(c))
  } catch {
    /* приватный режим / переполнение — не критично */
  }
}

// ── Кэш индив-слотов (stale-while-revalidate) ──
// Расписание тренера грузится с GAS при каждом открытии вкладки «Запись». Чтобы не мигать
// спиннером на каждом свапе, показываем последние известные слоты из localStorage, а свежие
// тянем в фоне. Устаревший слот при записи отсеет бэкенд (slot_taken/slot_gone → перезагрузка).
function slotsCacheKey(): string {
  return 'rc_slots_v1_' + userKey()
}

export function getCachedSlots(): IndivSlots | null {
  if (PREVIEW) return null
  try {
    const s = localStorage.getItem(slotsCacheKey())
    return s ? (JSON.parse(s) as IndivSlots) : null
  } catch {
    return null
  }
}

function saveSlotsCache(s: IndivSlots): void {
  if (PREVIEW) return
  try {
    localStorage.setItem(slotsCacheKey(), JSON.stringify(s))
  } catch {
    /* noop */
  }
}

// Стереть кэш кабинета и слотов (например при not_linked/auth — личность не подтверждена).
export function clearCachedCabinet(): void {
  if (PREVIEW) return
  try {
    localStorage.removeItem(cabinetCacheKey())
    localStorage.removeItem(slotsCacheKey())
  } catch {
    /* noop */
  }
}

export async function fetchCabinet(): Promise<Cabinet> {
  let c: Cabinet
  if (DEV) {
    await delay(350)
    // ?empty=1 — кабинет нового клиента: ноль на балансе, истории и записей нет.
    // Ровно это состояние нарисовано на макете дизайнера, иначе его не увидеть.
    const q = new URLSearchParams(window.location.search)
    c = {
      ...(q.has('empty') ? MOCK_CABINET_EMPTY : MOCK_CABINET),
      lessonFeedbackEnabled: getCachedCabinet()?.lessonFeedbackEnabled ?? true,
    }
    // ?fserror=1 — база не ответила боту (кэш есть: показываем его); ?fserror=2 — и кэша нет
    if (q.has('fserror')) {
      if (q.get('fserror') === '2') clearCachedCabinet()
      else {
        const tmr = new Date(Date.now() + 86400000)
        const d = String(tmr.getDate()).padStart(2, '0') + '.' + String(tmr.getMonth() + 1).padStart(2, '0') + '.' + tmr.getFullYear()
        saveCabinetCache({ ...c, upcoming: c.upcoming.map((u) => ({ ...u, date: d })), savedAt: Date.now() - 47 * 60000 })
      }
      c = { ...c, fsError: true, balanceTotal: c.balanceTotal + 5, upcoming: [], openGroups: [], lessonHistory: [] }
    }
  } else {
    const raw = await api<RawCabinet>('')
    if (!raw.ok) throw new ApiError(raw.error || 'server')
    c = adapt(raw)
  }
  if (c.fsError) {
    // База занятий не ответила боту. Вместо пустоты и завышенного остатка берём занятия,
    // группы и баланс из последней полной копии на устройстве. Неполные данные в кэш не пишем.
    const prev = getCachedCabinet()
    if (prev && !prev.fsError) c = mergeStale(c, prev)
  } else {
    c = { ...c, savedAt: Date.now() }
    saveCabinetCache(c)
  }
  return c
}

// дд.мм.гггг → гггг-мм-дд (для сравнения с сегодняшним днём); нераспознанное — ''
function dateKey(d: string): string {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})/.exec(d || '')
  return m ? m[3] + '-' + m[2] + '-' + m[1] : ''
}

// Свежее (покупки, профиль, афиша) — из ответа; занятия, группы и остаток — из кэша.
// Прошедшие занятия и группы из кэша убираем: «ближайшее» вчерашнее хуже, чем пусто.
function mergeStale(fresh: Cabinet, prev: Cabinet): Cabinet {
  const t = new Date()
  const today = t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0')
  const notPast = (d: string) => { const k = dateKey(d); return !k || k >= today }
  return {
    ...fresh,
    balanceTotal: prev.balanceTotal,
    nextExpiry: prev.nextExpiry,
    categories: prev.categories,
    upcoming: prev.upcoming.filter((u) => notPast(u.date)),
    openGroups: prev.openGroups.filter((g) => notPast(g.date)),
    lessonHistory: prev.lessonHistory,
    fsError: true,
    staleAt: prev.savedAt || 0,
    newPurchases: Math.max(0, fresh.purchaseHistory.length - prev.purchaseHistory.length),
  }
}

export async function fetchSlots(): Promise<IndivSlots> {
  let s: IndivSlots
  if (DEV) {
    await delay(250)
    s = MOCK_SLOTS
  } else {
    const raw = await api<RawSlots>('action=indivSlots')
    if (!raw.ok) throw new ApiError(raw.error || 'server')
    s = {
      trainer: raw.trainer,
      trainerRating: raw.trainerRating ?? null,
      canOffline: raw.canOffline,
      canOnline: raw.canOnline,
      remaining: raw.remaining,
      days: raw.days,
    }
  }
  saveSlotsCache(s)
  return s
}

/**
 * Обёртка для действий кабинета: НИКОГДА не бросает исключение.
 *
 * api() бросает ApiError при обрыве сети или нечитаемом ответе, а обработчики нажатий —
 * обычные async-функции без catch. Из-за этого исключение оставляло экран навсегда
 * застывшим на «Записываю…»/«Отменяю…»: подпись не менялась, даже если действие на
 * сервере фактически прошло (GAS медленный — ответ мог не доехать после успешной записи).
 *
 * Превращаем такой обрыв в обычный неуспешный результат, чтобы вызывающий код прошёл
 * по своей же ветке ошибки — и обязательно перечитал состояние с сервера.
 */
export async function safeAction<T extends { ok: boolean; error?: string }>(
  p: Promise<T>,
): Promise<T | { ok: false; error: string }> {
  try {
    return await p
  } catch (e) {
    return { ok: false, error: e instanceof ApiError ? e.code : 'server' }
  }
}

export async function bookIndiv(date: string, time: string, format: 'offline' | 'online'): Promise<ActionResult> {
  if (DEV) {
    await delay(400)
    return { ok: true }
  }
  return api('action=bookIndiv&date=' + encodeURIComponent(date) + '&time=' + encodeURIComponent(time) + '&format=' + format)
}

export async function cancelIndiv(lessonId: string): Promise<ActionResult> {
  if (DEV) {
    await delay(400)
    return { ok: true }
  }
  return api('action=cancelIndiv&lessonId=' + encodeURIComponent(lessonId))
}

// withGuest — записаться вдвоём: гость занимает место в группе, и второе занятие
// спишется с баланса записавшего при отметке посещаемости. Имя гостя необязательно.
export async function joinGroup(id: string, withGuest?: boolean, guestName?: string): Promise<ActionResult> {
  if (DEV) {
    await delay(400)
    return { ok: true }
  }
  let q = 'action=joinGroup&groupId=' + encodeURIComponent(id)
  if (withGuest) {
    q += '&guest=1'
    if (guestName) q += '&guestName=' + encodeURIComponent(guestName.slice(0, 40))
  }
  return api(q)
}

export async function leaveGroup(id: string): Promise<ActionResult> {
  if (DEV) {
    await delay(400)
    return { ok: true }
  }
  return api('action=leaveGroup&groupId=' + encodeURIComponent(id))
}

export async function saveProfile(p: Profile): Promise<SaveResult> {
  if (DEV) {
    await delay(400)
    return { ok: true }
  }
  const q =
    'action=saveProfile' +
    '&fio=' + encodeURIComponent(p.fio || '') +
    '&pemail=' + encodeURIComponent(p.email || '') +
    '&bdate=' + encodeURIComponent(p.birthdate || '') +
    '&gender=' + encodeURIComponent(p.gender || '') +
    '&city=' + encodeURIComponent(p.city || '') +
    '&level=' + encodeURIComponent(p.level || '')
  return api(q)
}

export async function setLessonFeedback(enabled: boolean): Promise<LessonFeedbackResult> {
  if (DEV) await delay(650)
  const result: LessonFeedbackResult = DEV
    ? { ok: true, lessonFeedbackEnabled: enabled }
    : await api('action=setLessonFeedback&enabled=' + (enabled ? '1' : '0'))
  if (!result.ok) return result
  if (result.lessonFeedbackEnabled !== enabled) return { ok: false, error: 'server' }
  const cached = getCachedCabinet()
  if (cached) saveCabinetCache({ ...cached, lessonFeedbackEnabled: enabled })
  return result
}

// Заявка на смену «номера покупок»: сам номер ничего не меняет до подтверждения
// администратора — бот только проверяет, что оплаты на нём есть, и шлёт карточку.
export async function claimPhone(phone: string): Promise<ClaimResult> {
  if (DEV) {
    await delay(500)
    return { ok: true, pending: true, phone: phone }
  }
  if (PREVIEW) return { ok: false, error: 'read_only' }
  const url = CABINET_SERVER + 'contactRequest'
  const initData = rawInitData()
  if (!initData) return { ok: false, error: 'auth' }
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData, kind: 'phone', value: phone }),
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    })
  } catch {
    return { ok: false, error: 'network' }
  }
  try {
    const result: ClaimResult = await response.json()
    if (!response.ok && result.ok !== false) return { ok: false, error: 'server' }
    return result
  } catch {
    return { ok: false, error: 'server' }
  }
}

export async function redeemCert(code: string): Promise<CertResult> {
  if (DEV) {
    await delay(400)
    return { ok: true, label: 'Групп. онлайн ×1' }
  }
  return api('action=redeemCert&code=' + encodeURIComponent(code))
}

// Пакеты событий отправляем на сервер при заполнении, по таймеру и при закрытии кабинета.
type TrackedEvent = { ev: string; det: string; at: number }

const TRACK_FLUSH_MS = 8000
const TRACK_MAX_BUFFER = 10
const TRACK_HARD_CAP = 25 // столько же принимает бот (TRACK_BATCH_MAX)

let trackBuffer: TrackedEvent[] = []
let trackTimer: ReturnType<typeof setTimeout> | null = null
let trackHooked = false

const EVENT_TRIAL = import.meta.env.MODE === 'owner-booking' && import.meta.env.VITE_EVENT_TRIAL === '1'
function flushTrack(): void {
  if (PREVIEW && !EVENT_TRIAL) return
  if (trackTimer) {
    clearTimeout(trackTimer)
    trackTimer = null
  }
  const initData = rawInitData()
  if (!trackBuffer.length || !initData) return
  const batch = trackBuffer.splice(0, TRACK_HARD_CAP)
  const now = Date.now()
  const items = batch.map((event) => [event.ev, event.det, Math.max(0, Math.round((now - event.at) / 1000))])
  try {
    if (EVENT_TRIAL) {
      const items = batch.map(e => [e.ev, e.ev === 'tab' ? e.det : '', Math.round((now - e.at) / 1000)])
      fetch('/v1/repchess-preview/track', {
        method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'strict-origin',
        keepalive: true, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initData: rawInitData(), batch: crypto.randomUUID(), items }),
      }).catch(() => {})
      return
    }
    fetch(CABINET_SERVER + 'track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData, batch: crypto.randomUUID(), version: APP_BUILD, items }),
      keepalive: true,
      credentials: 'omit',
      redirect: 'error',
    }).catch(() => {})
  } catch {
    /* Кабинет работает и при недоступной статистике. */
  }
}

// События, которые уходят сразу, не дожидаясь пачки. Пока это только `open`:
// по нему считается ежедневная статистика открытий кабинета, а пачка может не
// доехать, если человек открыл приложение и тут же выгрузил Telegram. Стоит это
// одного запроса на запуск — ровно как было до батчинга; экономию давали
// переключения вкладок, они в пачке и остаются.
const TRACK_IMMEDIATE = ['open']

export function track(event: string, detail?: string): void {
  if (DEV || (PREVIEW && !EVENT_TRIAL)) return
  try {
    if (!event) return
    trackBuffer.push({ ev: event, det: detail ? String(detail).slice(0, 80) : '', at: Date.now() })
    // Подписки вешаем ДО возможного выхода по «немедленному» событию: `open`
    // приходит первым, и выйди мы раньше — закрытие приложения осталось бы
    // неотслеженным до первого переключения вкладки.
    if (!trackHooked) {
      trackHooked = true
      // pagehide срабатывает при закрытии, visibilitychange — при сворачивании.
      window.addEventListener('pagehide', flushTrack)
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) flushTrack()
      })
    }
    if (TRACK_IMMEDIATE.indexOf(event) >= 0) {
      flushTrack()
      return
    }
    if (trackBuffer.length >= TRACK_MAX_BUFFER) {
      flushTrack()
      return
    }
    if (!trackTimer) trackTimer = setTimeout(flushTrack, TRACK_FLUSH_MS)
  } catch {
    /* noop */
  }
}

// Ошибки кабинета — в события (с 13.11.2026): «Пульс кабинета» в тренерке показывает их
// по видам (api — нет связи с ботом, js — ошибка скрипта, crash — упал экран), бот утром
// сигналит о всплеске. Не больше TRACK_ERR_MAX за запуск: зацикленная ошибка не засыплет базу.
const TRACK_ERR_MAX = 5
let trackErrCount = 0
export function trackError(kind: string, message: string): void {
  if (trackErrCount >= TRACK_ERR_MAX) return
  trackErrCount++
  track('error', kind + ':' + String(message || '').replace(/\s+/g, ' ').slice(0, 70))
}

// Нативное подтверждение Telegram; вне клиента — window.confirm.
export async function confirmDialog(message: string): Promise<boolean> {
  try {
    if (popup.open.isAvailable()) {
      const pressed = await popup.open({
        message,
        buttons: [
          { id: 'ok', type: 'default', text: 'Да' },
          { id: 'cancel', type: 'cancel' },
        ],
      })
      return pressed === 'ok'
    }
  } catch {
    /* упадём в window.confirm */
  }
  try {
    return window.confirm(message)
  } catch {
    return true
  }
}

export type Channel = 'mail' | 'week'
type Preferences = Record<Channel, boolean>
let demoPreferences: Preferences = { mail: true, week: true }
export async function subscriptions(channel?: Channel, enabled?: boolean): Promise<Preferences> {
  if (DEV) {
    if (channel && typeof enabled === 'boolean') demoPreferences = { ...demoPreferences, [channel]: enabled }
    return demoPreferences
  }
  const action = PREVIEW ? 'setLessonFeedback&scope=subscriptions' : 'subscriptions'
  const result = await api<Preferences & { ok: boolean }>('action=' + action +
    (channel ? '&channel=' + channel + '&enabled=' + (enabled ? '1' : '0') : ''))
  if (!result.ok || typeof result.mail !== 'boolean' || typeof result.week !== 'boolean'
      || (channel && result[channel] !== enabled)) throw new Error('subscriptions')
  return { mail: result.mail, week: result.week }
}
