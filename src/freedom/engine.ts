// Правила «Финансовой свободы». Чистая логика без интерфейса: состояние + действия.
import { nextRandom, randomSeed } from '../engine/rng';
import {
  BIG_DEALS,
  BOARD,
  CELL_INFO,
  DOODADS,
  LOAN_RATE,
  LOAN_STEP,
  MARKET,
  MAX_CHILDREN,
  PROF_BY_ID,
  PROFESSIONS,
  SMALL_DEALS,
  type DealCard,
  type DebtLine,
  type DoodadCard,
  type MarketCard,
} from './data';

export class FsError extends Error {}

export interface StockAsset {
  uid: string;
  kind: 'stock';
  symbol: string;
  name: string;
  shares: number;
  /** Средняя цена покупки за бумагу. */
  avg: number;
  dividend: number;
}

export interface PropertyAsset {
  uid: string;
  kind: 'property';
  group: 'realty' | 'business';
  type: string;
  name: string;
  cost: number;
  down: number;
  /** Ипотека или долг бизнеса — гасится при продаже. */
  debt: number;
  cashflow: number;
  units?: number;
}

export type Asset = StockAsset | PropertyAsset;

export interface FsPlayer {
  id: number;
  name: string;
  color: string;
  token: string;
  isBot: boolean;
  style?: string;
  prof: string;
  cash: number;
  children: number;
  debts: DebtLine[];
  bankLoan: number;
  assets: Asset[];
  position: number;
  /** Сколько ходов пропустить (после увольнения). */
  skip: number;
  /** Сколько ходов бросать два кубика (после благотворительности). */
  charity: number;
  escaped: boolean;
}

export type FsPhase = 'roll' | 'dealChoice' | 'deal' | 'market' | 'charity' | 'end' | 'gameover';

export type FsCard =
  | { deck: 'small' | 'big'; card: DealCard }
  | { deck: 'market'; card: MarketCard }
  | { deck: 'doodad'; card: DoodadCard };

export interface FsDeck {
  order: string[];
  index: number;
}

export interface FsState {
  game: 'freedom';
  version: 1;
  players: FsPlayer[];
  current: number;
  phase: FsPhase;
  dice: number[] | null;
  card: FsCard | null;
  decks: Record<'small' | 'big' | 'market' | 'doodad', FsDeck>;
  /** Кто уже ответил на карточку рынка/акций (продал или отказался) — для ботов. */
  responded: number[];
  winner: number | null;
  turn: number;
  rng: number;
  uid: number;
  log: string[];
}

export type FsAction =
  | { type: 'roll' }
  | { type: 'chooseDeal'; size: 'small' | 'big' }
  | { type: 'buy'; qty?: number }
  | { type: 'pass' }
  | { type: 'sell'; uid: string; qty?: number }
  | { type: 'done' }
  | { type: 'donate' }
  | { type: 'skipCharity' }
  | { type: 'takeLoan'; amount: number }
  | { type: 'repayLoan'; amount: number }
  | { type: 'payDebt'; id: string }
  | { type: 'endTurn' };

export type FsEvent =
  | { kind: 'dice'; dice: number[] }
  | { kind: 'move'; player: number; from: number; to: number }
  | { kind: 'money'; player: number; delta: number; why: string }
  | { kind: 'card'; card: FsCard }
  | { kind: 'info'; player: number; title: string; text: string; tone: 'good' | 'bad' | 'info' }
  | { kind: 'escape'; player: number };

export interface FsSetup {
  name: string;
  isBot: boolean;
  color: string;
  token: string;
  style?: string;
  prof?: string;
}

const CARD_BY_ID: Record<string, DealCard | MarketCard | DoodadCard> = Object.fromEntries(
  [...SMALL_DEALS, ...BIG_DEALS, ...MARKET, ...DOODADS].map((c) => [c.id, c]),
);

export function money(n: number): string {
  return `${Math.round(n).toLocaleString('ru-RU')} ₽`;
}

export class FsGame {
  state: FsState;
  private events: FsEvent[] = [];

  constructor(state: FsState) {
    this.state = state;
  }

  static create(setups: FsSetup[], seed = randomSeed()): FsGame {
    if (setups.length < 1 || setups.length > 6) throw new FsError('Нужно от 1 до 6 игроков');
    const g = new FsGame({
      game: 'freedom',
      version: 1,
      players: [],
      current: 0,
      phase: 'roll',
      dice: null,
      card: null,
      decks: {
        small: { order: SMALL_DEALS.map((c) => c.id), index: 0 },
        big: { order: BIG_DEALS.map((c) => c.id), index: 0 },
        market: { order: MARKET.map((c) => c.id), index: 0 },
        doodad: { order: DOODADS.map((c) => c.id), index: 0 },
      },
      responded: [],
      winner: null,
      turn: 1,
      rng: seed,
      uid: 1,
      log: [],
    });
    const profs = g.shuffled(PROFESSIONS.map((p) => p.id));
    g.state.players = setups.map((s, i) => {
      const prof = PROF_BY_ID[s.prof ?? ''] ?? PROF_BY_ID[profs[i % profs.length]];
      return {
        id: i,
        name: s.name,
        color: s.color,
        token: s.token,
        isBot: s.isBot,
        ...(s.style ? { style: s.style } : {}),
        prof: prof.id,
        cash: prof.savings,
        children: 0,
        debts: prof.debts.map((d) => ({ ...d })),
        bankLoan: 0,
        assets: [],
        position: 0,
        skip: 0,
        charity: 0,
        escaped: false,
      };
    });
    for (const k of ['small', 'big', 'market', 'doodad'] as const) g.state.decks[k].order = g.shuffled(g.state.decks[k].order);
    g.log(`Игра началась. Цель — чтобы пассивный доход превысил расходы.`);
    return g;
  }

  // ——————————————— Запросы ———————————————

  player(id: number): FsPlayer {
    return this.state.players[id];
  }

  prof(p: FsPlayer) {
    return PROF_BY_ID[p.prof];
  }

  /** Пассивный доход: аренда, бизнес, дивиденды. */
  passive(p: FsPlayer): number {
    return p.assets.reduce((n, a) => n + (a.kind === 'property' ? a.cashflow : a.shares * a.dividend), 0);
  }

  loanPayment(p: FsPlayer): number {
    return Math.round(p.bankLoan * LOAN_RATE);
  }

  expenses(p: FsPlayer): number {
    const pr = this.prof(p);
    return pr.tax + pr.other + p.children * pr.perChild + p.debts.reduce((n, d) => n + d.payment, 0) + this.loanPayment(p);
  }

  income(p: FsPlayer): number {
    return this.prof(p).salary + this.passive(p);
  }

  cashflow(p: FsPlayer): number {
    return this.income(p) - this.expenses(p);
  }

  /** Сколько процентов пути до свободы: пассивный доход / расходы. */
  progress(p: FsPlayer): number {
    const e = this.expenses(p);
    return e <= 0 ? 100 : Math.min(100, Math.round((this.passive(p) / e) * 100));
  }

  /** Активы, которые можно продать по текущей карточке рынка или акций. */
  sellable(p: FsPlayer): { asset: Asset; price: number }[] {
    const c = this.state.card;
    if (!c) return [];
    if ((c.deck === 'small' || c.deck === 'big') && c.card.kind === 'stock') {
      const card = c.card;
      return p.assets.filter((a): a is StockAsset => a.kind === 'stock' && a.symbol === card.symbol).map((a) => ({ asset: a, price: card.price }));
    }
    if (c.deck !== 'market') return [];
    const m = c.card;
    if (m.kind === 'sell' && m.price > 0) {
      return p.assets
        .filter((a): a is PropertyAsset => a.kind === 'property' && m.types.includes(a.type))
        .map((a) => ({ asset: a, price: m.perUnit ? m.price * (a.units ?? 1) : m.price }));
    }
    if (m.kind === 'sellMult') {
      return p.assets
        .filter((a): a is PropertyAsset => a.kind === 'property' && m.types.includes(a.type))
        .map((a) => ({ asset: a, price: Math.round(a.cost * m.mult) }));
    }
    return [];
  }

  actor(): number {
    return this.state.current;
  }

  drainEvents(): FsEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  can(playerId: number, action: FsAction): boolean {
    const copy = new FsGame(structuredClone(this.state));
    try {
      copy.dispatch(playerId, action);
      return true;
    } catch (e) {
      if (e instanceof FsError) return false;
      throw e;
    }
  }

  // ——————————————— Действия ———————————————

  dispatch(playerId: number, a: FsAction): void {
    const s = this.state;
    if (s.phase === 'gameover') throw new FsError('Игра окончена');
    const p = this.player(playerId);
    if (!p) throw new FsError('Нет такого игрока');
    // Продать по карточке рынка/акций может любой игрок; остальное — только тот, чей ход.
    if (a.type !== 'sell' && playerId !== s.current) throw new FsError('Сейчас не ваш ход');
    switch (a.type) {
      case 'roll':
        return this.roll(p);
      case 'chooseDeal':
        return this.chooseDeal(p, a.size);
      case 'buy':
        return this.buy(p, a.qty);
      case 'pass':
        return this.passDeal(p);
      case 'sell':
        return this.sell(p, a.uid, a.qty);
      case 'done':
        return this.doneMarket();
      case 'donate':
        return this.donate(p);
      case 'skipCharity':
        if (s.phase !== 'charity') throw new FsError('Нечего пропускать');
        s.phase = 'end';
        return;
      case 'takeLoan':
        return this.takeLoan(p, a.amount);
      case 'repayLoan':
        return this.repayLoan(p, a.amount);
      case 'payDebt':
        return this.payDebt(p, a.id);
      case 'endTurn':
        return this.endTurn();
    }
  }

  private roll(p: FsPlayer): void {
    const s = this.state;
    if (s.phase !== 'roll') throw new FsError('Сейчас нельзя бросать кубик');
    if (p.skip > 0) {
      p.skip--;
      this.info(p, 'Пропуск хода', `${p.name} ищет новую работу${p.skip ? ` — ещё ${p.skip} ${p.skip === 1 ? 'ход' : 'хода'}` : ''}`, 'bad');
      s.phase = 'end';
      return;
    }
    const n = p.charity > 0 ? 2 : 1;
    if (p.charity > 0) p.charity--;
    const dice = Array.from({ length: n }, () => 1 + Math.floor(this.random() * 6));
    s.dice = dice;
    this.emit({ kind: 'dice', dice });
    const steps = dice.reduce((a, b) => a + b, 0);
    const from = p.position;
    // Зарплата — за каждую клетку «Зарплата» на пути (включая ту, где остановились).
    for (let i = 1; i <= steps; i++) {
      const pos = (from + i) % BOARD.length;
      if (BOARD[pos] === 'payday') this.payday(p);
    }
    p.position = (from + steps) % BOARD.length;
    this.emit({ kind: 'move', player: p.id, from, to: p.position });
    this.land(p);
  }

  private payday(p: FsPlayer): void {
    const cf = this.cashflow(p);
    if (cf < 0 && p.cash + cf < 0) return this.bankrupt(p);
    this.addCash(p, cf, 'Зарплата');
    this.info(p, 'Зарплата', `${p.name} получает денежный поток за месяц`, cf >= 0 ? 'good' : 'bad');
    this.log(`${p.name}: зарплата, денежный поток ${money(cf)}.`);
  }

  /**
   * Банкротство: денежный поток отрицательный и денег не хватает. Банк забирает активы за полцены
   * (вложенного) и гасит ими кредит. Если и после этого поток в минусе — игрок начинает заново.
   */
  private bankrupt(p: FsPlayer): void {
    let got = 0;
    for (const a of p.assets) got += a.kind === 'stock' ? Math.round((a.shares * a.avg) / 2) : Math.round(a.down / 2);
    p.assets = [];
    p.cash += got;
    const repay = Math.min(p.bankLoan, Math.floor(p.cash / LOAN_STEP) * LOAN_STEP);
    p.bankLoan -= repay;
    p.cash -= repay;
    if (this.cashflow(p) >= 0) {
      this.info(p, 'Банкротство', `${p.name} не хватило денег: банк забрал все активы за полцены и погасил часть кредита`, 'bad');
      this.log(`${p.name}: банкротство — активы проданы банку.`);
      return;
    }
    const pr = this.prof(p);
    p.cash = pr.savings;
    p.bankLoan = 0;
    p.debts = pr.debts.map((d) => ({ ...d }));
    p.skip = 2;
    this.info(p, 'Банкротство', `${p.name} разорён: всё имущество ушло банку. Начинает заново и пропускает 2 хода`, 'bad');
    this.log(`${p.name}: полное банкротство, начинает заново.`);
  }

  private land(p: FsPlayer): void {
    const s = this.state;
    const type = BOARD[p.position];
    switch (type) {
      case 'payday':
        s.phase = 'end';
        return;
      case 'deal':
        s.phase = 'dealChoice';
        return;
      case 'market':
        return this.drawMarket(p);
      case 'doodad': {
        const card = this.draw('doodad') as DoodadCard;
        s.card = { deck: 'doodad', card };
        this.emit({ kind: 'card', card: s.card });
        if (card.credit) {
          p.debts.push({ ...card.credit, id: `${card.credit.id}-${this.state.uid++}` });
          this.log(`${p.name}: ${card.name} — в кредит, платёж ${money(card.credit.payment)} в месяц.`);
        } else {
          this.charge(p, card.amount, card.name);
          this.log(`${p.name}: ${card.name}, ${money(card.amount)}.`);
        }
        s.phase = 'end';
        return;
      }
      case 'charity':
        s.phase = 'charity';
        return;
      case 'baby':
        if (p.children < MAX_CHILDREN) {
          p.children++;
          this.info(p, 'Ребёнок', `У ${p.name} пополнение! Расходы растут на ${money(this.prof(p).perChild)} в месяц`, 'info');
          this.log(`${p.name}: родился ребёнок.`);
        } else {
          this.info(p, 'Ребёнок', `У ${p.name} уже ${MAX_CHILDREN} детей — расходы не меняются`, 'info');
        }
        s.phase = 'end';
        return;
      case 'downsize': {
        const e = this.expenses(p);
        this.charge(p, e, 'Увольнение');
        p.skip = 2;
        this.info(p, 'Увольнение', `${p.name} теряет работу: платит месячные расходы и пропускает 2 хода`, 'bad');
        this.log(`${p.name}: увольнение, расходы ${money(e)}.`);
        s.phase = 'end';
        return;
      }
    }
  }

  private chooseDeal(p: FsPlayer, size: 'small' | 'big'): void {
    const s = this.state;
    if (s.phase !== 'dealChoice') throw new FsError('Сейчас не время выбирать сделку');
    const card = this.draw(size) as DealCard;
    s.card = { deck: size, card };
    s.responded = [];
    s.phase = 'deal';
    this.emit({ kind: 'card', card: s.card });
    this.log(`${p.name} тянет ${size === 'small' ? 'малую' : 'крупную'} сделку: ${card.name}.`);
  }

  private buy(p: FsPlayer, qty = 0): void {
    const s = this.state;
    const c = s.card;
    if (s.phase !== 'deal' || !c || (c.deck !== 'small' && c.deck !== 'big')) throw new FsError('Нечего покупать');
    const card = c.card;
    if (card.kind === 'stock') {
      if (!Number.isInteger(qty) || qty <= 0) throw new FsError('Укажите количество');
      const cost = qty * card.price;
      if (cost > p.cash) throw new FsError('Не хватает денег — возьмите кредит в банке');
      this.addCash(p, -cost, card.name);
      const have = p.assets.find((a): a is StockAsset => a.kind === 'stock' && a.symbol === card.symbol);
      if (have) {
        have.avg = Math.round((have.avg * have.shares + cost) / (have.shares + qty));
        have.shares += qty;
      } else {
        p.assets.push({ uid: `a${s.uid++}`, kind: 'stock', symbol: card.symbol, name: card.name, shares: qty, avg: card.price, dividend: card.dividend });
      }
      this.log(`${p.name} покупает ${qty} шт. «${card.name}» по ${money(card.price)}.`);
    } else {
      if (card.down > p.cash) throw new FsError('Не хватает на взнос — возьмите кредит в банке');
      this.addCash(p, -card.down, card.name);
      p.assets.push({
        uid: `a${s.uid++}`,
        kind: 'property',
        group: card.group,
        type: card.type,
        name: card.name,
        cost: card.cost,
        down: card.down,
        debt: card.cost - card.down,
        cashflow: card.cashflow,
        ...(card.units ? { units: card.units } : {}),
      });
      this.log(`${p.name} покупает «${card.name}»: взнос ${money(card.down)}, поток ${money(card.cashflow)}.`);
      this.info(p, 'Покупка', `${p.name} покупает «${card.name}»`, 'good');
    }
    this.checkEscape(p);
    // Акции: после покупки другие ещё могут продать свои бумаги по этой цене.
    if (card.kind === 'stock') return;
    this.finishCard();
  }

  private passDeal(p: FsPlayer): void {
    const s = this.state;
    if (s.phase !== 'deal') throw new FsError('Нечего пропускать');
    this.log(`${p.name} пропускает сделку.`);
    this.finishCard();
  }

  private sell(p: FsPlayer, uid: string, qty?: number): void {
    const s = this.state;
    if (s.phase !== 'deal' && s.phase !== 'market') throw new FsError('Сейчас нечего продавать');
    const offer = this.sellable(p).find((o) => o.asset.uid === uid);
    if (!offer) throw new FsError('Этот актив сейчас не продать');
    const a = offer.asset;
    if (a.kind === 'stock') {
      const n = qty ?? a.shares;
      if (!Number.isInteger(n) || n <= 0 || n > a.shares) throw new FsError('Неверное количество');
      const got = n * offer.price;
      a.shares -= n;
      if (a.shares === 0) p.assets = p.assets.filter((x) => x !== a);
      this.addCash(p, got, `Продажа: ${a.name}`);
      this.log(`${p.name} продаёт ${n} шт. «${a.name}» по ${money(offer.price)}.`);
      this.info(p, 'Продажа', `${p.name} продаёт ${n} шт. «${a.name}» за ${money(got)}`, 'good');
    } else {
      const got = offer.price - a.debt;
      p.assets = p.assets.filter((x) => x !== a);
      this.addCash(p, got, `Продажа: ${a.name}`);
      this.log(`${p.name} продаёт «${a.name}» за ${money(offer.price)}, на руки ${money(got)}.`);
      this.info(p, 'Продажа', `${p.name} продаёт «${a.name}» за ${money(offer.price)}. После погашения долга на руки: ${money(got)}`, got >= 0 ? 'good' : 'bad');
    }
    if (!s.responded.includes(p.id)) s.responded.push(p.id);
    this.checkEscape(p);
  }

  private doneMarket(): void {
    const s = this.state;
    if (s.phase !== 'market' && s.phase !== 'deal') throw new FsError('Нечего завершать');
    this.finishCard();
  }

  private drawMarket(p: FsPlayer): void {
    const s = this.state;
    const card = this.draw('market') as MarketCard;
    s.card = { deck: 'market', card };
    s.responded = [];
    this.emit({ kind: 'card', card: s.card });
    this.log(`Рынок: ${card.text}`);
    switch (card.kind) {
      case 'split':
        for (const pl of s.players) {
          for (const a of pl.assets) {
            if (a.kind === 'stock' && a.symbol === card.symbol) {
              a.shares = Math.floor(a.shares * card.factor);
              a.avg = Math.round(a.avg / card.factor);
            }
          }
          pl.assets = pl.assets.filter((a) => a.kind !== 'stock' || a.shares > 0);
        }
        s.phase = 'end';
        return;
      case 'expense':
        if (p.assets.some((a) => a.kind === 'property' && card.types.includes(a.type))) this.charge(p, card.amount, 'Ремонт');
        s.phase = 'end';
        return;
      case 'boost':
        for (const pl of s.players) {
          for (const a of pl.assets) if (a.kind === 'property' && card.types.includes(a.type)) a.cashflow += card.delta;
          this.checkEscape(pl);
        }
        s.phase = 'end';
        return;
      default:
        s.phase = s.players.some((pl) => this.sellable(pl).length) ? 'market' : 'end';
    }
  }

  private finishCard(): void {
    const s = this.state;
    if (s.phase === 'gameover') return;
    s.phase = 'end';
  }

  private donate(p: FsPlayer): void {
    const s = this.state;
    if (s.phase !== 'charity') throw new FsError('Сейчас не время для благотворительности');
    const amount = Math.round(this.income(p) * 0.1);
    if (amount > p.cash) throw new FsError('Не хватает денег на пожертвование');
    this.addCash(p, -amount, 'Благотворительность');
    p.charity = 3;
    this.log(`${p.name} жертвует ${money(amount)} — три хода с двумя кубиками.`);
    this.info(p, 'Добро', `${p.name} жертвует ${money(amount)}. Следующие 3 хода — два кубика`, 'good');
    s.phase = 'end';
  }

  private takeLoan(p: FsPlayer, amount: number): void {
    if (!Number.isInteger(amount) || amount <= 0 || amount % LOAN_STEP) throw new FsError(`Кредит — суммами, кратными ${money(LOAN_STEP)}`);
    p.bankLoan += amount;
    this.addCash(p, amount, 'Кредит банка');
    this.log(`${p.name} берёт кредит ${money(amount)} (платёж +${money(amount * LOAN_RATE)} в месяц).`);
  }

  private repayLoan(p: FsPlayer, amount: number): void {
    if (!Number.isInteger(amount) || amount <= 0 || amount % LOAN_STEP) throw new FsError(`Гасить — суммами, кратными ${money(LOAN_STEP)}`);
    if (amount > p.bankLoan) throw new FsError('Долг меньше этой суммы');
    if (amount > p.cash) throw new FsError('Не хватает денег');
    p.bankLoan -= amount;
    this.addCash(p, -amount, 'Погашение кредита');
    this.log(`${p.name} гасит кредит на ${money(amount)}.`);
    this.checkEscape(p);
  }

  private payDebt(p: FsPlayer, id: string): void {
    const d = p.debts.find((x) => x.id === id);
    if (!d) throw new FsError('Нет такого долга');
    if (d.debt > p.cash) throw new FsError('Не хватает денег, чтобы погасить долг целиком');
    p.debts = p.debts.filter((x) => x !== d);
    this.addCash(p, -d.debt, `Погашение: ${d.name}`);
    this.log(`${p.name} гасит «${d.name}» — расходы меньше на ${money(d.payment)} в месяц.`);
    this.checkEscape(p);
  }

  private endTurn(): void {
    const s = this.state;
    if (s.phase === 'deal' || s.phase === 'market') this.finishCard();
    if (s.phase !== 'end') throw new FsError('Сначала завершите ход');
    s.card = null;
    s.dice = null;
    s.responded = [];
    s.current = (s.current + 1) % s.players.length;
    s.turn++;
    s.phase = 'roll';
  }

  // ——————————————— Служебное ———————————————

  /** Обязательная трата: если денег не хватает — банк выдаёт кредит. */
  private charge(p: FsPlayer, amount: number, why: string): void {
    if (amount <= 0) return;
    if (p.cash < amount) {
      const need = Math.ceil((amount - p.cash) / LOAN_STEP) * LOAN_STEP;
      p.bankLoan += need;
      this.addCash(p, need, 'Кредит банка');
      this.info(p, 'Кредит', `${p.name} не хватает денег — банк выдаёт кредит ${money(need)}`, 'bad');
      this.log(`${p.name}: не хватило денег, кредит ${money(need)}.`);
    }
    this.addCash(p, -amount, why);
  }

  private addCash(p: FsPlayer, delta: number, why: string): void {
    if (!delta) return;
    p.cash += delta;
    // Отрицательный денежный поток может увести в минус — тогда сразу кредит.
    if (p.cash < 0) {
      const need = Math.ceil(-p.cash / LOAN_STEP) * LOAN_STEP;
      p.bankLoan += need;
      p.cash += need;
      this.log(`${p.name}: деньги кончились, кредит ${money(need)}.`);
    }
    this.emit({ kind: 'money', player: p.id, delta, why });
  }

  private checkEscape(p: FsPlayer): void {
    const s = this.state;
    if (s.phase === 'gameover' || p.escaped) return;
    if (this.passive(p) > this.expenses(p)) {
      p.escaped = true;
      s.winner = p.id;
      s.phase = 'gameover';
      this.emit({ kind: 'escape', player: p.id });
      this.log(`${p.name} вырывается из гонки: пассивный доход больше расходов!`);
    }
  }

  private draw(deck: 'small' | 'big' | 'market' | 'doodad'): DealCard | MarketCard | DoodadCard {
    const d = this.state.decks[deck];
    if (d.index >= d.order.length) {
      d.order = this.shuffled(d.order);
      d.index = 0;
    }
    return CARD_BY_ID[d.order[d.index++]];
  }

  private shuffled<T>(arr: T[]): T[] {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  private random(): number {
    const [v, next] = nextRandom(this.state.rng);
    this.state.rng = next;
    return v;
  }

  private info(p: FsPlayer, title: string, text: string, tone: 'good' | 'bad' | 'info'): void {
    this.emit({ kind: 'info', player: p.id, title, text, tone });
  }

  private emit(e: FsEvent): void {
    this.events.push(e);
  }

  private log(msg: string): void {
    const log = this.state.log;
    log.push(msg);
    if (log.length > 200) log.splice(0, log.length - 200);
  }
}

export { CELL_INFO };
