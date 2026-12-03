// «Финансовая свобода»: профессии, поле и карточки. Все суммы — в рублях в месяц (доходы и
// расходы) или разовые (цены, взносы, траты).

export interface DebtLine {
  id: string;
  name: string;
  /** Ежемесячный платёж. */
  payment: number;
  /** Остаток долга — столько нужно заплатить, чтобы погасить его целиком. */
  debt: number;
}

export interface Profession {
  id: string;
  name: string;
  emoji: string;
  salary: number;
  tax: number;
  /** Прочие расходы: еда, транспорт, связь, одежда… */
  other: number;
  /** Расход на каждого ребёнка. */
  perChild: number;
  savings: number;
  debts: DebtLine[];
}

const mortgage = (payment: number, debt: number): DebtLine => ({ id: 'mortgage', name: 'Ипотека', payment, debt });
const car = (payment: number, debt: number): DebtLine => ({ id: 'car', name: 'Автокредит', payment, debt });
const card = (payment: number, debt: number): DebtLine => ({ id: 'card', name: 'Кредитная карта', payment, debt });
const study = (payment: number, debt: number): DebtLine => ({ id: 'study', name: 'Кредит на учёбу', payment, debt });
const loan = (payment: number, debt: number): DebtLine => ({ id: 'consumer', name: 'Потребкредит', payment, debt });

export const PROFESSIONS: Profession[] = [
  { id: 'courier', name: 'Курьер', emoji: '🚴', salary: 70000, tax: 9100, other: 20000, perChild: 7000, savings: 30000, debts: [car(5000, 150000), card(4000, 80000)] },
  { id: 'teacher', name: 'Учитель', emoji: '👩‍🏫', salary: 65000, tax: 8450, other: 18000, perChild: 6000, savings: 50000, debts: [mortgage(15000, 1800000), card(3000, 60000)] },
  { id: 'nurse', name: 'Медсестра', emoji: '👩‍⚕️', salary: 75000, tax: 9750, other: 20000, perChild: 7000, savings: 40000, debts: [mortgage(18000, 2100000), car(6000, 180000), card(3000, 70000)] },
  { id: 'taxi', name: 'Таксист', emoji: '🚕', salary: 90000, tax: 11700, other: 25000, perChild: 8000, savings: 35000, debts: [car(15000, 600000), card(5000, 100000)] },
  { id: 'engineer', name: 'Инженер', emoji: '🛠️', salary: 140000, tax: 18200, other: 35000, perChild: 11000, savings: 120000, debts: [mortgage(35000, 4200000), car(9000, 350000), card(6000, 150000)] },
  { id: 'sales', name: 'Менеджер по продажам', emoji: '📈', salary: 160000, tax: 20800, other: 45000, perChild: 12000, savings: 100000, debts: [mortgage(40000, 4800000), car(12000, 500000), card(8000, 200000), loan(5000, 150000)] },
  { id: 'lawyer', name: 'Юрист', emoji: '⚖️', salary: 200000, tax: 26000, other: 50000, perChild: 15000, savings: 150000, debts: [mortgage(55000, 6500000), study(10000, 500000), car(12000, 550000), card(8000, 220000)] },
  { id: 'coder', name: 'Программист', emoji: '💻', salary: 250000, tax: 32500, other: 60000, perChild: 18000, savings: 300000, debts: [mortgage(70000, 8500000), car(15000, 700000), card(10000, 250000)] },
  { id: 'dentist', name: 'Стоматолог', emoji: '🦷', salary: 300000, tax: 39000, other: 70000, perChild: 20000, savings: 250000, debts: [mortgage(85000, 10000000), study(15000, 700000), car(20000, 1000000), card(10000, 300000)] },
  { id: 'pilot', name: 'Пилот', emoji: '✈️', salary: 350000, tax: 45500, other: 80000, perChild: 22000, savings: 400000, debts: [mortgage(100000, 12000000), car(25000, 1200000), card(12000, 350000)] },
];

export const PROF_BY_ID = Object.fromEntries(PROFESSIONS.map((p) => [p.id, p])) as Record<string, Profession>;

// ——————————————————— Поле ———————————————————

export type CellType = 'deal' | 'payday' | 'market' | 'doodad' | 'charity' | 'baby' | 'downsize';

export const CELL_INFO: Record<CellType, { name: string; emoji: string; color: string; hint: string }> = {
  deal: { name: 'Сделка', emoji: '💡', color: '#3a86ff', hint: 'Малая или крупная сделка' },
  payday: { name: 'Зарплата', emoji: '💰', color: '#2bb673', hint: 'Получаете денежный поток' },
  market: { name: 'Рынок', emoji: '📊', color: '#9b5de5', hint: 'Покупатели на ваши активы' },
  doodad: { name: 'Траты', emoji: '🛍️', color: '#ff4d6d', hint: 'Непредвиденные расходы' },
  charity: { name: 'Добро', emoji: '❤️', color: '#f15bb5', hint: '10% дохода — 3 хода с двумя кубиками' },
  baby: { name: 'Ребёнок', emoji: '👶', color: '#ffbe0b', hint: 'Расходы растут' },
  downsize: { name: 'Увольнение', emoji: '📦', color: '#6c6896', hint: 'Платите расходы, 2 хода без игры' },
};

/** 24 клетки круга «будней». Зарплата начисляется при проходе через клетку «Зарплата». */
export const BOARD: CellType[] = [
  'deal', 'doodad', 'deal', 'charity', 'deal', 'payday',
  'deal', 'market', 'deal', 'baby', 'deal', 'payday',
  'deal', 'market', 'deal', 'doodad', 'deal', 'downsize',
  'deal', 'payday', 'deal', 'market', 'deal', 'doodad',
];

// ——————————————————— Карточки ———————————————————

export interface StockCard {
  id: string;
  deck: 'small' | 'big';
  kind: 'stock';
  symbol: string;
  name: string;
  price: number;
  /** Обычный диапазон цены — подсказка, дёшево сейчас или дорого. */
  min: number;
  max: number;
  /** Дивиденд в месяц на одну бумагу (у фондов). */
  dividend: number;
  text: string;
}

export interface PropertyCard {
  id: string;
  deck: 'small' | 'big';
  kind: 'property';
  /** realty — недвижимость, business — бизнес. */
  group: 'realty' | 'business';
  /** Тип для покупателей на рынке: studio, room, garage, flat, house, plex, biz-small, biz, warehouse, office, land. */
  type: string;
  name: string;
  cost: number;
  down: number;
  cashflow: number;
  /** Квартир в доходном доме (покупатели платят за каждую). */
  units?: number;
  text: string;
}

export type DealCard = StockCard | PropertyCard;

export const STOCKS: Record<string, { name: string; min: number; max: number; dividend: number }> = {
  TECH: { name: 'ТехноСтарт', min: 500, max: 4000, dividend: 0 },
  ENRG: { name: 'МосЭнерджи', min: 1000, max: 5000, dividend: 0 },
  NORD: { name: 'Северный банк', min: 800, max: 3500, dividend: 0 },
  BOND: { name: 'Фонд облигаций «Надёжный»', min: 10000, max: 10000, dividend: 110 },
};

const stock = (id: string, deck: 'small' | 'big', symbol: string, price: number, text: string): StockCard => ({
  id,
  deck,
  kind: 'stock',
  symbol,
  name: STOCKS[symbol].name,
  price,
  min: STOCKS[symbol].min,
  max: STOCKS[symbol].max,
  dividend: STOCKS[symbol].dividend,
  text,
});

const prop = (
  id: string,
  deck: 'small' | 'big',
  group: 'realty' | 'business',
  type: string,
  name: string,
  cost: number,
  down: number,
  cashflow: number,
  text: string,
  units?: number,
): PropertyCard => ({
  id,
  deck,
  kind: 'property',
  group,
  type,
  name,
  cost,
  down,
  // Доходность чуть выше реальной — чтобы партия не тянулась часами.
  cashflow: cashflow > 0 ? Math.round((cashflow * DEAL_BOOST) / 1000) * 1000 : cashflow,
  text,
  ...(units ? { units } : {}),
});
const DEAL_BOOST = 1.2;

export const SMALL_DEALS: DealCard[] = [
  stock('s1', 'small', 'TECH', 500, 'Стартап провалил запуск — акции на дне. Кто-то верит, что они отскочат.'),
  stock('s2', 'small', 'TECH', 800, 'Слухи о сделке с крупной компанией. Акции понемногу растут.'),
  stock('s3', 'small', 'TECH', 1500, 'Компания вышла в ноль. Аналитики спорят о будущем.'),
  stock('s4', 'small', 'TECH', 2500, 'Новый продукт стал хитом — бумаги в цене.'),
  stock('s5', 'small', 'TECH', 4000, 'Ажиотаж! Все покупают — а может, пора продавать?'),
  stock('s6', 'small', 'ENRG', 1000, 'Авария на станции, акции упали вдвое.'),
  stock('s7', 'small', 'ENRG', 2500, 'Стабильный год, тарифы растут.'),
  stock('s8', 'small', 'ENRG', 5000, 'Рекордная прибыль — акции на максимуме.'),
  stock('s9', 'small', 'NORD', 800, 'Банк оштрафовали — бумаги подешевели.'),
  stock('s10', 'small', 'NORD', 2000, 'Банк открыл сто новых отделений.'),
  stock('s11', 'small', 'NORD', 3500, 'Банк признан лучшим в стране. Дорого.'),
  stock('s12', 'small', 'BOND', 10000, 'Надёжный доход: каждая бумага приносит 110 ₽ в месяц.'),
  stock('s13', 'small', 'BOND', 10000, 'Облигации снова в продаже — спокойный доход без риска.'),
  prop('s14', 'small', 'realty', 'studio', 'Студия в Подмосковье', 3500000, 150000, 12000, 'Небольшая студия рядом с электричкой. Арендаторы найдутся быстро.'),
  prop('s15', 'small', 'realty', 'studio', 'Студия у метро', 4500000, 200000, 18000, 'Пять минут пешком до метро — сдаётся за день.'),
  prop('s16', 'small', 'realty', 'room', 'Комната в коммуналке', 1800000, 80000, 6000, 'Комната в центре. Соседи шумные, зато недорого.'),
  prop('s17', 'small', 'realty', 'room', 'Комната под ремонт', 1500000, 60000, -2000, 'Дёшево, но расходы на ремонт пока выше аренды.'),
  prop('s18', 'small', 'realty', 'garage', 'Гараж в кооперативе', 900000, 40000, 4000, 'Гаражи всегда нужны: под машину, склад или мастерскую.'),
  prop('s19', 'small', 'realty', 'garage', 'Машиноместо в новом ЖК', 1200000, 60000, 6000, 'Парковки во дворе нет — жильцы разберут места.'),
  prop('s20', 'small', 'business', 'biz-small', 'Кофейный автомат в бизнес-центре', 120000, 120000, 9000, 'Автомат варит кофе сам — вы только пополняете зёрна.'),
  prop('s21', 'small', 'business', 'biz-small', 'Островок с кофе в ТЦ', 250000, 250000, 16000, 'Готовая точка с бариста и постоянными клиентами.'),
  prop('s22', 'small', 'realty', 'land', 'Участок 6 соток', 300000, 300000, 0, 'Дохода нет, но рядом обещают построить шоссе.'),
  prop('s23', 'small', 'business', 'biz-small', 'Фотобудка в парке', 100000, 100000, 7000, 'Туристы фотографируются круглый год.'),
  prop('s24', 'small', 'realty', 'studio', 'Студия-новостройка', 4000000, 400000, 9000, 'Дом только сдали — аренда пока ниже рынка.'),
];

export const BIG_DEALS: DealCard[] = [
  prop('b1', 'big', 'realty', 'flat', 'Двушка в спальном районе', 9000000, 600000, 25000, 'Хорошая квартира рядом со школой — семьи снимают надолго.'),
  prop('b2', 'big', 'realty', 'flat', 'Двушка у парка', 11000000, 800000, 32000, 'Вид на парк, свежий ремонт.'),
  prop('b3', 'big', 'realty', 'house', 'Таунхаус', 15000000, 1000000, 40000, 'Отдельный вход, участок, гараж.'),
  prop('b4', 'big', 'realty', 'house', 'Дом в Подмосковье', 13000000, 900000, 30000, 'Сдаётся семье на круглый год.'),
  prop('b5', 'big', 'realty', 'house', 'Дом с проблемами', 10000000, 500000, 5000, 'Дёшево: крыша течёт, но жильцы есть.'),
  prop('b6', 'big', 'realty', 'plex', 'Доходный дом на 4 квартиры', 30000000, 2000000, 80000, 'Четыре квартиры — четыре арендатора.', 4),
  prop('b7', 'big', 'realty', 'plex', 'Доходный дом на 8 квартир', 55000000, 3500000, 150000, 'Небольшой дом целиком ваш.', 8),
  prop('b8', 'big', 'realty', 'plex', 'Апарт-комплекс на 12 апартаментов', 80000000, 5000000, 220000, 'Апартаменты у делового центра — спрос высокий.', 12),
  prop('b9', 'big', 'business', 'biz', 'Автомойка', 8000000, 1200000, 90000, 'Три поста, очередь по выходным.'),
  prop('b10', 'big', 'business', 'biz', 'Пекарня', 6000000, 1000000, 60000, 'Свежий хлеб по утрам — у дома всегда очередь.'),
  prop('b11', 'big', 'business', 'biz', 'Сеть пунктов выдачи заказов', 4000000, 700000, 45000, 'Три пункта в жилых кварталах.'),
  prop('b12', 'big', 'business', 'biz', 'Шиномонтаж', 5000000, 900000, 50000, 'Два сезона в году — аншлаг.'),
  prop('b13', 'big', 'realty', 'warehouse', 'Склад под аренду', 20000000, 1500000, 70000, 'Склад у кольцевой — маркетплейсы ищут такие.'),
  prop('b14', 'big', 'realty', 'office', 'Помещение на первом этаже', 25000000, 2000000, 95000, 'Сдаётся под аптеку или кафе.'),
  prop('b15', 'big', 'business', 'biz', 'Частный детский сад', 7000000, 1100000, 70000, 'Лицензия есть, очередь из родителей тоже.'),
  prop('b16', 'big', 'realty', 'land', 'Земля под коттеджи', 5000000, 2000000, 0, 'Дохода нет, но застройщики уже приценивались.'),
];

export type MarketCard =
  | { id: string; kind: 'sell'; types: string[]; price: number; perUnit?: boolean; text: string }
  | { id: string; kind: 'sellMult'; types: string[]; mult: number; text: string }
  | { id: string; kind: 'split'; symbol: string; factor: 2 | 0.5; text: string }
  | { id: string; kind: 'expense'; types: string[]; amount: number; text: string }
  | { id: string; kind: 'boost'; types: string[]; delta: number; text: string };

export const MARKET: MarketCard[] = [
  { id: 'm1', kind: 'sell', types: ['studio'], price: 5500000, text: 'Молодая пара ищет студию. Предлагают 5 500 000 ₽ за любую.' },
  { id: 'm2', kind: 'sell', types: ['studio'], price: 7000000, text: 'Рядом открыли метро — студии подорожали. Покупатель даёт 7 000 000 ₽.' },
  { id: 'm3', kind: 'sell', types: ['room'], price: 2500000, text: 'Расселяют коммуналку: за комнату дают 2 500 000 ₽.' },
  { id: 'm4', kind: 'sell', types: ['garage'], price: 1600000, text: 'Сосед ищет гараж или машиноместо — 1 600 000 ₽.' },
  { id: 'm5', kind: 'sell', types: ['flat'], price: 14000000, text: 'Семья с детьми ищет двушку. Предлагают 14 000 000 ₽.' },
  { id: 'm6', kind: 'sell', types: ['flat'], price: 12000000, text: 'Инвестор скупает двушки по 12 000 000 ₽.' },
  { id: 'm7', kind: 'sell', types: ['house'], price: 20000000, text: 'Айтишник переезжает за город — купит дом за 20 000 000 ₽.' },
  { id: 'm8', kind: 'sell', types: ['plex'], price: 9000000, perUnit: true, text: 'Фонд недвижимости покупает доходные дома: 9 000 000 ₽ за каждую квартиру.' },
  { id: 'm9', kind: 'sell', types: ['plex'], price: 7000000, perUnit: true, text: 'Покупатель на доходный дом: 7 000 000 ₽ за квартиру.' },
  { id: 'm10', kind: 'sell', types: ['warehouse'], price: 30000000, text: 'Маркетплейсу нужен склад — 30 000 000 ₽.' },
  { id: 'm11', kind: 'sell', types: ['office'], price: 35000000, text: 'Аптечная сеть выкупает помещения на первых этажах — 35 000 000 ₽.' },
  { id: 'm12', kind: 'sellMult', types: ['land'], mult: 3, text: 'Рядом построили шоссе! Застройщик выкупает землю втрое дороже покупки.' },
  { id: 'm13', kind: 'sellMult', types: ['biz-small'], mult: 2, text: 'Предприниматель хочет готовый малый бизнес — заплатит вдвое больше вложенного.' },
  { id: 'm14', kind: 'sellMult', types: ['biz'], mult: 1.5, text: 'Сеть франшиз выкупает бизнесы: полторы цены покупки.' },
  { id: 'm15', kind: 'split', symbol: 'TECH', factor: 2, text: 'ТехноСтарт дробит акции 2 к 1: у владельцев бумаг становится вдвое больше.' },
  { id: 'm16', kind: 'split', symbol: 'ENRG', factor: 0.5, text: 'МосЭнерджи проводит обратное дробление: бумаг у владельцев становится вдвое меньше.' },
  { id: 'm17', kind: 'expense', types: ['house', 'plex'], amount: 150000, text: 'Ремонт крыши: если у вас есть дом или доходный дом — заплатите 150 000 ₽.' },
  { id: 'm18', kind: 'expense', types: ['studio', 'room', 'flat'], amount: 50000, text: 'Арендатор затопил соседей: владелец квартиры платит 50 000 ₽.' },
  { id: 'm19', kind: 'boost', types: ['biz', 'biz-small'], delta: 10000, text: 'В районе открылся бизнес-центр: каждый ваш бизнес приносит на 10 000 ₽ больше.' },
  { id: 'm20', kind: 'sell', types: ['studio', 'flat'], price: 0, text: 'Рынок затих: покупателей нет. Держите активы и ждите своего часа.' },
];

export interface DoodadCard {
  id: string;
  name: string;
  amount: number;
  /** Покупка в кредит: вместо оплаты добавляется долг с ежемесячным платежом. */
  credit?: DebtLine;
}

export const DOODADS: DoodadCard[] = [
  { id: 'd1', name: 'Новый смартфон', amount: 60000 },
  { id: 'd2', name: 'Ужин в ресторане с друзьями', amount: 12000 },
  { id: 'd3', name: 'Отпуск на море', amount: 180000 },
  { id: 'd4', name: 'Годовой абонемент в фитнес', amount: 30000 },
  { id: 'd5', name: 'Ремонт машины', amount: 50000 },
  { id: 'd6', name: 'Подарки на Новый год', amount: 40000 },
  { id: 'd7', name: 'Штраф за парковку', amount: 5000 },
  { id: 'd8', name: 'Кофемашина домой', amount: 35000 },
  { id: 'd9', name: 'Билеты на концерт', amount: 15000 },
  { id: 'd10', name: 'Сломался ноутбук', amount: 70000 },
  { id: 'd11', name: 'Свадьба друга', amount: 25000 },
  { id: 'd12', name: 'Курс «Как стать миллионером»', amount: 45000 },
  { id: 'd13', name: 'Лечение зубов', amount: 80000 },
  { id: 'd14', name: 'Новая куртка на распродаже', amount: 20000 },
  { id: 'd15', name: 'Велосипед', amount: 50000 },
  { id: 'd16', name: 'Телевизор в кредит', amount: 0, credit: { id: 'tv', name: 'Кредит на телевизор', payment: 4000, debt: 120000 } },
];

/** Шаг банковского кредита и ставка: 10% от суммы долга в месяц. */
export const LOAN_STEP = 10000;
export const LOAN_RATE = 0.1;
export const MAX_CHILDREN = 3;
