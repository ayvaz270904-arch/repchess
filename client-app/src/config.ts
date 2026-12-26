// Версия сборки кабинета — уходит с каждым событием (?action=track&v=…), чтобы в «Пульсе
// кабинета» падение раздела можно было связать с выкладкой. Менять при каждой заметной правке.
export const APP_BUILD = '12.26-server-cabinet'

export const POLICY_URL = 'https://edu.repchess.ru/policy'
export const OFFER_URL = 'https://edu.repchess.ru/offer'
export const HELPER_URL = 'https://t.me/RepChess_Edu_Helper'

// Кнопки покупки на Главной. UTM — чтобы аналитика сайта видела переходы из бота.
export const BUY_LINKS: [string, string][] = [
  ['Выбрать пакет на сайте', 'https://edu.repchess.ru?utm_source=telegram&utm_medium=bot_cabinet&utm_campaign=buy'],
]
