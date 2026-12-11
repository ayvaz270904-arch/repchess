// Внутренний снимок для бота. Бот проверяет Telegram и сам собирает публичный
// ответ кабинета, включая доступ к ссылкам, запись и историю по нужным почтам.
import { encFields } from './fsrest.js'
import { clean, paymentsRows } from './payments.js'
import { ApiError, lessonEmailFilter, table } from './store.js'

const LESSON_FIELDS = ['_date', 'studentEmail', 'time', 'trainerName', 'format', 'type', 'status', 'notes', 'groupLessonId']
const GROUP_FIELDS = ['_date', 'time', 'venue', 'format', 'trainerName', 'trainerId', 'maxStudents', 'attendanceMarked',
  'regOpen', 'regOpensAt', 'voiceUrl', 'studioUrl', 'needsSched', 'notes', 'studentEmails', 'studentNames', 'studentIds',
  'guestOf', 'guestNames']
const TRAINER_FIELDS = ['name', 'assignedStudents']

function fsRows(rows, fields) {
  return rows.map(({ id, doc }) => ({
    document: {
      name: id,
      fields: encFields(Object.fromEntries(fields.filter(f => Object.hasOwn(doc, f)).map(f => [f, doc[f]]))),
    },
  }))
}

async function loadPayments(client, phone, email) {
  return JSON.parse(await paymentsRows(client, new URLSearchParams({ phone, email: email.toLowerCase() })))
}

function paymentEmails(payments, phone) {
  if (!phone) return []
  const headers = payments.columns.map(h => String(h).trim())
  const phoneIndex = headers.indexOf('Phone')
  const emailIndex = headers.indexOf('Email')
  if (phoneIndex < 0 || emailIndex < 0) return []
  return payments.rows
    .filter(row => String(row[phoneIndex] ?? '').replace(/\D/g, '').slice(-10) === phone)
    .map(row => clean(row[emailIndex]).toLowerCase())
    .filter(Boolean)
}

export async function cabinetSnapshot(client, body) {
  const { email, phone, today, emails, includePayments, includeGroups, includeTrainers } = body || {}
  if (typeof email !== 'string' || email.length > 320 ||
      typeof phone !== 'string' || (phone && !/^\d{10}$/.test(phone)) ||
      typeof today !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(today) ||
      !Array.isArray(emails) || emails.length > 1000 || emails.some(e => typeof e !== 'string' || !e || e.length > 320) ||
      [includePayments, includeGroups, includeTrainers].some(b => typeof b !== 'boolean') ||
      (includePayments && !email && !phone)) {
    throw new ApiError('invalid-argument', 'неверный запрос данных кабинета')
  }
  const payments = includePayments ? await loadPayments(client, phone, email) : null
  // Гостю не читаем занятия. Дополнительные почты из оплат здесь только
  // кандидаты: бот исключит общие почты тем же расчётом, что в обычном пути.
  const candidates = email ? [...new Set(payments ? [email, ...paymentEmails(payments, phone)] : emails)] : []
  const { rows: [data] } = await client.query(`
    SELECT
      (SELECT jsonb_agg(jsonb_build_object('id', id, 'doc', doc) ORDER BY id COLLATE "C")
       FROM ${table('lessons')}
       WHERE ${lessonEmailFilter('$1')} AND doc->'studentEmail' = ANY($2::jsonb[])) AS lessons,
      (SELECT jsonb_agg(jsonb_build_object('id', id, 'doc', doc) ORDER BY id COLLATE "C")
       FROM ${table('groupLessons')}
       WHERE $3::boolean AND is_public AND doc->'isPublic' = 'true'::jsonb
         AND lesson_date >= $4 AND jsonb_typeof(doc->'_date') = 'string') AS groups,
      (SELECT jsonb_agg(jsonb_build_object('id', id, 'doc', doc) ORDER BY id COLLATE "C")
       FROM ${table('trainers')} WHERE $5::boolean) AS trainers
  `, [candidates, candidates.map(e => JSON.stringify(e)), includeGroups, today, !!email && includeTrainers])
  return {
    payments,
    lessons: fsRows(data.lessons || [], LESSON_FIELDS),
    groups: fsRows(data.groups || [], GROUP_FIELDS),
    trainers: fsRows(data.trainers || [], TRAINER_FIELDS),
  }
}
