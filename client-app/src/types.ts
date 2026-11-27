export type IconName =
  | 'pin'
  | 'globe'
  | 'calendar'
  | 'users'
  | 'check'
  | 'card'
  | 'ticket'
  | 'gift'
  | 'clock'
  | 'user'

export interface BalanceCategory {
  key: string
  icon: IconName
  color: string
  title: string
  until?: string
  count: number
  group: 'indiv' | 'group'
}

export interface UpcomingLesson {
  id: string
  date: string
  time?: string
  type: string
  trainerName?: string
  // Заметка тренера к БУДУЩЕМУ занятию — «что будет на занятии»
  notes?: string
  cancellable?: boolean
}

// ── Запись: индивидуальные слоты ──
export type SlotFormat = 'both' | 'offline' | 'online'
export interface Slot {
  time: string
  format: SlotFormat
}
export interface SlotDay {
  date: string
  dow: string
  label: string
  slots: Slot[]
}
export interface IndivSlots {
  trainer?: string
  // Средняя оценка тренера по отзывам клиентов (бот, _trRatingForClient). Без числа
  // оценок — так решил владелец; null, пока оценок меньше пяти.
  trainerRating?: number | null
  canOffline: boolean
  canOnline: boolean
  remaining: number
  days: SlotDay[]
}

// ── Запись: групповые занятия ──
export interface GroupLesson {
  id: string
  date: string
  time?: string
  format: 'online' | 'offline'
  venue?: string
  trainerName?: string
  // Средняя оценка тренера группы (см. IndivSlots.trainerRating)
  trainerRating?: number | null
  // Программа занятия — заметка тренера с групповой карточки. По ней человек
  // и решает, идти или нет, поэтому показываем прямо в «Записи».
  notes?: string
  count: number
  max?: number
  joined?: boolean
  // Этот клиент записался с другом. Гость занимает место в группе и стоит второго
  // занятия с баланса пригласившего — списывается тренером при отметке.
  myGuest?: boolean
  regOpen?: boolean
  // Тренер уже сдал посещаемость. Занятие остаётся на экране до конца его дня,
  // но записаться нельзя — сервер такую запись отклонит.
  attendanceDone?: boolean
  opensAt?: string
  hasLinks?: boolean
  linksOpen?: boolean
  voiceUrl?: string
  studioUrl?: string
  canJoin?: boolean
}

// ── Афиша: расписание недели ──
export interface ScheduleItem {
  time: string
  title: string
  url?: string
  ticketUrl?: string
  ticketLabel?: string
}
export interface ScheduleDay {
  date: string
  label: string
  items: ScheduleItem[]
}
// Главное событие для баннера афиши. Считает бот: закреплённое в /admin, иначе
// ближайшее непрошедшее (см. _featuredEvent в bot.gs).
export interface FeaturedEvent extends ScheduleItem {
  date: string
  label: string
  manual?: boolean
}
export interface Schedule {
  days: ScheduleDay[]
  note?: { text: string; url?: string }
  postUrl?: string
  featured?: FeaturedEvent | null
}

// ── История ──
export interface LessonHist {
  id: string
  date: string
  time?: string
  type: string
  status: 'done' | 'absent'
  notes?: string
  // Бот присылает имя тренера для каждого занятия — раньше кабинет его выбрасывал
  trainerName?: string
}
export interface PurchaseHist {
  id: string
  date: string
  label: string
  price: number
  expired?: boolean
}

// ── Профиль ──
export interface Profile {
  fio?: string
  email?: string
  age?: string
  birthdate?: string // дд.мм.гггг (у новых анкет; у старых остаётся age)
  gender?: '' | 'м' | 'ж'
  city?: string
  level?: string
}

export interface Cabinet {
  name: string
  role: string
  balanceTotal: number
  nextExpiry?: string
  categories: BalanceCategory[]
  upcoming: UpcomingLesson[]
  openGroups: GroupLesson[]
  schedule?: Schedule
  lessonHistory: LessonHist[]
  purchaseHistory: PurchaseHist[]
  profile?: Profile
  email?: string
  emailPending?: boolean
  lessonFeedbackEnabled?: boolean
  // Номер, по которому кабинет ищет оплаты, и номер из заявки на его смену,
  // ждущей подтверждения администратора (см. claimPhone в bot.gs). Оба — уже
  // в человеческом виде «+7 999 123-45-67».
  phone?: string
  phonePending?: string
  refLink?: string
  buyLinks: [string, string][]
  promoAvailable?: boolean
  // База занятий (Firebase) не ответила боту: занятия, группы и остаток неполные.
  // Показываем ошибку, а не «занятий нет» и не завышенный баланс (случай 09.11.2026).
  fsError?: boolean
  // Когда кабинет сохранён в кэш (мс). При сбое базы показываем этот кэш вместо пустоты:
  // staleAt = savedAt той копии, newPurchases = сколько покупок пришло после неё.
  savedAt?: number
  staleAt?: number
  newPurchases?: number
}
