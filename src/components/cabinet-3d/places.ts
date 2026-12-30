import type { ClientLocale } from '@/modules/platform/telegram/client-labels';

/** The names on the live map; `rank` says from how far away a city is named (1 = always). */
export interface NamedPlace {
  name: Record<ClientLocale, string>;
  lon: number;
  lat: number;
}

export const CITIES: (NamedPlace & { rank: number })[] = [
  { name: { uz: 'Yiwu', ru: 'Иу', en: 'Yiwu' }, lon: 120.07, lat: 29.31, rank: 1 },
  { name: { uz: 'Qashqar', ru: 'Кашгар', en: 'Kashgar' }, lon: 75.99, lat: 39.47, rank: 1 },
  { name: { uz: 'Toshkent', ru: 'Ташкент', en: 'Tashkent' }, lon: 69.24, lat: 41.31, rank: 1 },
  { name: { uz: 'Guanchjou', ru: 'Гуанчжоу', en: 'Guangzhou' }, lon: 113.26, lat: 23.13, rank: 1 },
  { name: { uz: 'Sian', ru: 'Сиань', en: 'Xi’an' }, lon: 108.94, lat: 34.34, rank: 2 },
  { name: { uz: 'Lanchjou', ru: 'Ланьчжоу', en: 'Lanzhou' }, lon: 103.83, lat: 36.06, rank: 2 },
  { name: { uz: 'Urumchi', ru: 'Урумчи', en: 'Urumqi' }, lon: 87.62, lat: 43.82, rank: 2 },
  { name: { uz: 'Pekin', ru: 'Пекин', en: 'Beijing' }, lon: 116.4, lat: 39.9, rank: 2 },
  { name: { uz: 'Shanxay', ru: 'Шанхай', en: 'Shanghai' }, lon: 121.47, lat: 31.23, rank: 3 },
  { name: { uz: 'Olmaota', ru: 'Алматы', en: 'Almaty' }, lon: 76.89, lat: 43.24, rank: 2 },
  { name: { uz: 'O‘sh', ru: 'Ош', en: 'Osh' }, lon: 72.8, lat: 40.53, rank: 3 },
  { name: { uz: 'Andijon', ru: 'Андижан', en: 'Andijan' }, lon: 72.34, lat: 40.78, rank: 3 },
  { name: { uz: 'Qo‘qon', ru: 'Коканд', en: 'Kokand' }, lon: 70.94, lat: 40.53, rank: 4 },
  { name: { uz: 'Samarqand', ru: 'Самарканд', en: 'Samarkand' }, lon: 66.96, lat: 39.65, rank: 3 },
  { name: { uz: 'Nankin', ru: 'Нанкин', en: 'Nanjing' }, lon: 118.78, lat: 32.06, rank: 4 },
  { name: { uz: 'Chjenchjou', ru: 'Чжэнчжоу', en: 'Zhengzhou' }, lon: 113.63, lat: 34.75, rank: 3 },
  { name: { uz: 'Xami', ru: 'Хами', en: 'Hami' }, lon: 93.5, lat: 42.8, rank: 4 },
  { name: { uz: 'Turfon', ru: 'Турфан', en: 'Turpan' }, lon: 89.18, lat: 42.95, rank: 4 },
  { name: { uz: 'Korla', ru: 'Корла', en: 'Korla' }, lon: 86.15, lat: 41.73, rank: 4 },
  { name: { uz: 'Oqsuv', ru: 'Аксу', en: 'Aksu' }, lon: 80.26, lat: 41.17, rank: 4 },
  { name: { uz: 'Xorgos', ru: 'Хоргос', en: 'Khorgos' }, lon: 80.4, lat: 44.2, rank: 3 },
  { name: { uz: 'Irkeshtam', ru: 'Иркештам', en: 'Irkeshtam' }, lon: 73.92, lat: 39.68, rank: 4 },
  { name: { uz: 'Sari-Tosh', ru: 'Сары-Таш', en: 'Sary-Tash' }, lon: 73.26, lat: 39.73, rank: 4 },
  { name: { uz: 'Gulcha', ru: 'Гульча', en: 'Gulcha' }, lon: 73.44, lat: 40.31, rank: 4 },
  {
    name: { uz: 'Qamchiq dovoni', ru: 'перевал Камчик', en: 'Kamchik pass' },
    lon: 70.55,
    lat: 41.13,
    rank: 5,
  },
  { name: { uz: 'Bishkek', ru: 'Бишкек', en: 'Bishkek' }, lon: 74.6, lat: 42.87, rank: 3 },
  { name: { uz: 'Chimkent', ru: 'Шымкент', en: 'Shymkent' }, lon: 69.6, lat: 42.32, rank: 3 },
  { name: { uz: 'Taroz', ru: 'Тараз', en: 'Taraz' }, lon: 71.38, lat: 42.9, rank: 4 },
  { name: { uz: 'Dushanbe', ru: 'Душанбе', en: 'Dushanbe' }, lon: 68.78, lat: 38.56, rank: 4 },
  { name: { uz: 'Namangan', ru: 'Наманган', en: 'Namangan' }, lon: 71.67, lat: 41, rank: 5 },
  { name: { uz: 'Farg‘ona', ru: 'Фергана', en: 'Fergana' }, lon: 71.78, lat: 40.39, rank: 5 },
  { name: { uz: 'Buxoro', ru: 'Бухара', en: 'Bukhara' }, lon: 64.42, lat: 39.77, rank: 4 },
  { name: { uz: 'Uxan', ru: 'Ухань', en: 'Wuhan' }, lon: 114.3, lat: 30.59, rank: 3 },
  { name: { uz: 'Chansha', ru: 'Чанша', en: 'Changsha' }, lon: 112.94, lat: 28.23, rank: 3 },
];

export const LANDS: NamedPlace[] = [
  { name: { uz: 'XITOY', ru: 'КИТАЙ', en: 'CHINA' }, lon: 103, lat: 33 },
  { name: { uz: 'QOZOG‘ISTON', ru: 'КАЗАХСТАН', en: 'KAZAKHSTAN' }, lon: 68, lat: 48 },
  { name: { uz: 'O‘ZBEKISTON', ru: 'УЗБЕКИСТАН', en: 'UZBEKISTAN' }, lon: 63.5, lat: 41.8 },
  { name: { uz: 'QIRG‘IZISTON', ru: 'КЫРГЫЗСТАН', en: 'KYRGYZSTAN' }, lon: 75.2, lat: 41.7 },
  { name: { uz: 'TOJIKISTON', ru: 'ТАДЖИКИСТАН', en: 'TAJIKISTAN' }, lon: 71.2, lat: 38.3 },
  { name: { uz: 'MO‘G‘ULISTON', ru: 'МОНГОЛИЯ', en: 'MONGOLIA' }, lon: 103, lat: 46.6 },
  { name: { uz: 'HINDISTON', ru: 'ИНДИЯ', en: 'INDIA' }, lon: 79, lat: 23 },
  { name: { uz: 'ROSSIYA', ru: 'РОССИЯ', en: 'RUSSIA' }, lon: 95, lat: 54.5 },
  { name: { uz: 'TURKMANISTON', ru: 'ТУРКМЕНИСТАН', en: 'TURKMENISTAN' }, lon: 59.5, lat: 39.2 },
  { name: { uz: 'AFG‘ONISTON', ru: 'АФГАНИСТАН', en: 'AFGHANISTAN' }, lon: 65.5, lat: 33.8 },
  { name: { uz: 'POKISTON', ru: 'ПАКИСТАН', en: 'PAKISTAN' }, lon: 68.8, lat: 29 },
  { name: { uz: 'ERON', ru: 'ИРАН', en: 'IRAN' }, lon: 54.5, lat: 32.5 },
];
