import { BOARD, JAIL_FINE, groupCells, isOwnable } from '../data/board';
import { Game, MAX_COUNTERS } from './game';
import { GROUP_TRAFFIC, getPersona, type Persona } from './personas';
import type { Action, ColorGroup, TradeOffer } from './types';

const GROUPS: ColorGroup[] = ['brown', 'lightblue', 'pink', 'orange', 'red', 'yellow', 'green', 'darkblue'];

type Owners = (number | null)[];

export function personaOf(game: Game, pid: number): Persona {
  return getPersona(game.player(pid).style);
}

/**
 * «Случайность» бота: зависит только от состояния партии, поэтому одинаковая при проверке
 * действия и при его выполнении, при откате хода и повторе.
 */
function chance(game: Game, pid: number, salt: number): number {
  let h = (game.state.rngState ^ Math.imul(pid + 1, 0x9e3779b1) ^ Math.imul(salt + 7, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Ценность клетки для бота: цена, а для знатока — с поправкой на то, как часто на неё встают. */
function cellWorth(id: number, ps: Persona): number {
  const cell = BOARD[id];
  return cell.price! * (ps.landingAware && cell.group ? GROUP_TRAFFIC[cell.group] : 1);
}

/** Условная «сила» владений игрока: стоимость клеток + бонус за монополии. */
function holdingsValue(game: Game, pid: number, owners: Owners, ps: Persona): number {
  let v = 0;
  owners.forEach((o, id) => {
    if (o !== pid) return;
    v += game.state.cells[id].mortgaged ? cellWorth(id, ps) / 2 : cellWorth(id, ps);
  });
  return v + monopolyBonus(pid, owners, ps);
}

function monopolyBonus(pid: number, owners: Owners, ps: Persona): number {
  let bonus = 0;
  for (const g of GROUPS) {
    const ids = groupCells(g);
    if (ids.every((id) => owners[id] === pid)) bonus += ids.reduce((sum, id) => sum + cellWorth(id, ps), 0) * 1.5;
  }
  const stations = owners.filter((o, id) => o === pid && BOARD[id].type === 'station').length;
  bonus += [0, 0, 500, 1500, 3000][stations];
  return bonus;
}

function applyTrade(owners: Owners, o: TradeOffer): Owners {
  const after = [...owners];
  for (const id of o.giveCells) after[id] = o.to;
  for (const id of o.getCells) after[id] = o.from;
  return after;
}

/**
 * Затянувшаяся партия: после 100-го хода боты понемногу становятся сговорчивее (до 60% прежней
 * несговорчивости к 200-му ходу) — иначе жёсткие боты могут вечно не отдавать друг другу монополии.
 */
function lateFactor(game: Game): number {
  return Math.max(0.6, 1 - Math.max(0, game.state.turnNumber - 100) / 250);
}

/** Недавно (за последние 6 ходов) эти двое уже пытались договориться и не смогли. */
function recentlyFailed(game: Game, a: number, b: number): boolean {
  const now = game.state.turnNumber;
  return Object.entries(game.state.rejectedOffers ?? {}).some(
    ([key, r]) => (key.startsWith(`${a}>${b}|`) || key.startsWith(`${b}>${a}|`)) && r.turn !== undefined && now - r.turn < 6,
  );
}

/** Чистая выгода от обмена для игрока pid (участника сделки) — по меркам его характера. */
export function tradeGain(game: Game, pid: number, o: TradeOffer, ps: Persona = personaOf(game, pid)): number {
  const owners = game.state.cells.map((c) => c.owner);
  const after = applyTrade(owners, o);
  const other = pid === o.from ? o.to : o.from;
  const money = pid === o.from ? o.getMoney - o.giveMoney : o.giveMoney - o.getMoney;
  const mine = holdingsValue(game, pid, after, ps) - holdingsValue(game, pid, owners, ps) + money;
  const theirMonopolies = monopolyBonus(other, after, ps) - monopolyBonus(other, owners, ps);
  return mine - theirMonopolies * ps.theirWeight * lateFactor(game);
}

export function botAcceptsTrade(game: Game, pid: number, o: TradeOffer): boolean {
  const ps = personaOf(game, pid);
  const mood = ps.noise ? (chance(game, pid, 11) * 2 - 1) * ps.noise * 2000 : 0;
  return tradeGain(game, pid, o, ps) > ps.acceptMargin * lateFactor(game) + mood;
}

/**
 * Встречное предложение бота: те же улицы, но деньги — так, чтобы сделка его устроила,
 * плюс «запас на торг». С каждым раундом запас тает: бот уступает, и торг сходится.
 */
function counterOffer(game: Game, pid: number, o: TradeOffer): Action | null {
  const s = game.state;
  const ps = personaOf(game, pid);
  const round = s.tradeRound ?? 0;
  if (!ps.haggle || round >= MAX_COUNTERS) return null;
  const gain = tradeGain(game, pid, o, ps);
  const cushion = ps.haggle * 0.6 ** Math.floor(round / 2) * (ps.noise ? 0.5 + chance(game, pid, 21 + round) : 1);
  const need = Math.ceil((ps.acceptMargin * lateFactor(game) + cushion - gain) / 100) * 100;
  if (need <= 0) return null;
  // Сколько денег бот получает в итоге (отрицательное — платит сам).
  let net = o.giveMoney - o.getMoney + need;
  const proposer = game.player(o.from);
  if (net > proposer.money) net = Math.floor(proposer.money / 100) * 100;
  const offer: TradeOffer = {
    from: pid,
    to: o.from,
    giveCells: [...o.getCells],
    getCells: [...o.giveCells],
    giveMoney: Math.max(0, -net),
    getMoney: Math.max(0, net),
  };
  // Даже с доплатой сделка не нужна — тогда просто отказ.
  const mirrored: TradeOffer = { from: o.from, to: pid, giveCells: offer.getCells, getCells: offer.giveCells, giveMoney: offer.getMoney, getMoney: offer.giveMoney };
  if (tradeGain(game, pid, mirrored, ps) <= ps.acceptMargin * lateFactor(game)) return null;
  const { from: _from, ...rest } = offer;
  const action: Action = { type: 'counterTrade', offer: rest };
  return game.can(pid, action) ? action : null;
}

function groupFree(game: Game, group: ColorGroup): boolean {
  return groupCells(group).every((id) => game.state.cells[id].houses === 0);
}

/** Согласится ли партнёр — как это видит бот (о людях судит по «среднему» игроку). */
function partnerLikes(game: Game, partner: number, o: TradeOffer, lowball: number): boolean {
  const p = game.player(partner);
  if (!p.isBot) return tradeGain(game, partner, o, getPersona(undefined)) > -lowball;
  return botAcceptsTrade(game, partner, o) || (lowball > 0 && tradeGain(game, partner, o) > -lowball);
}

/** Ищет обмен, который соберёт боту монополию. */
function findTrade(game: Game, pid: number, ps: Persona): Action | null {
  const s = game.state;
  if (s.tradesThisTurn >= ps.trades) return null;
  const me = game.player(pid);
  for (const g of GROUPS) {
    const ids = groupCells(g);
    const mineCount = ids.filter((id) => s.cells[id].owner === pid).length;
    if (mineCount === 0 || mineCount === ids.length || !groupFree(game, g)) continue;
    const missing = ids.filter((id) => s.cells[id].owner !== pid);
    const owners = new Set(missing.map((id) => s.cells[id].owner));
    if (owners.size !== 1 || owners.has(null)) continue;
    const partner = [...owners][0]!;
    if (game.player(partner).bankrupt) continue;
    // Только что не договорились — не надоедаем тем же предложением каждый ход.
    if (recentlyFailed(game, pid, partner)) continue;

    // Что из моего поможет партнёру собрать его группу?
    const sweeteners: number[] = [];
    for (const pg of GROUPS) {
      if (pg === g || !groupFree(game, pg)) continue;
      const pids = groupCells(pg);
      const need = pids.filter((id) => s.cells[id].owner !== partner);
      if (need.length && need.every((id) => s.cells[id].owner === pid)) sweeteners.push(...need);
    }
    // Станции и службы — тоже хорошая разменная монета.
    const extras = game
      .ownedBy(pid)
      .filter((id) => !BOARD[id].group && !sweeteners.includes(id))
      .slice(0, 1);

    const budget = Math.max(0, me.money - ps.reserve);
    const variants: number[][] = [sweeteners, extras, []];
    for (const give of variants) {
      for (let m = 0; m <= budget; m += 250) {
        const offer: TradeOffer = { from: pid, to: partner, giveCells: give, getCells: missing, giveMoney: m, getMoney: 0 };
        if (tradeGain(game, pid, offer, ps) <= 0) break;
        // После отказа — только лучше для партнёра: больше денег или больше улиц.
        if (!game.canReoffer(offer)) continue;
        if (!partnerLikes(game, partner, offer, ps.lowball)) continue;
        // Щедрый бот доплачивает сверху, чтобы сделка точно прошла.
        if (ps.overpay) {
          const extra = Math.min(ps.overpay, budget - m);
          const rich = { ...offer, giveMoney: m + Math.max(0, extra) };
          if (tradeGain(game, pid, rich, ps) > 0) offer.giveMoney = rich.giveMoney;
        }
        const { from: _from, ...rest } = offer;
        const action: Action = { type: 'proposeTrade', offer: rest };
        if (game.can(pid, action)) return action;
        break;
      }
    }
  }
  return null;
}

/** Принесёт ли покупка клетки игроку полную группу (или станцию к уже имеющимся). */
function completesSet(game: Game, playerId: number, cellId: number): boolean {
  const cell = BOARD[cellId];
  if (!cell.group) return game.countOwned(playerId, cell.type as 'station' | 'utility') > 0;
  return groupCells(cell.group).every((id) => id === cellId || game.state.cells[id].owner === playerId);
}

/** Блокирует ли покупка чужую монополию. */
function blocksOpponent(game: Game, playerId: number, cellId: number): boolean {
  const cell = BOARD[cellId];
  if (!cell.group) return false;
  const others = groupCells(cell.group).filter((id) => id !== cellId);
  const owners = new Set(others.map((id) => game.state.cells[id].owner));
  return owners.size === 1 && !owners.has(null) && !owners.has(playerId);
}

/** Насколько выгодно поставить следующий дом: прирост аренды на рубль вложений. */
function buildValue(game: Game, id: number, ps: Persona): number {
  const cell = BOARD[id];
  const h = game.state.cells[id].houses;
  const gain = cell.rent![h + 1] - cell.rent![h];
  return (gain / cell.houseCost!) * (ps.landingAware ? GROUP_TRAFFIC[cell.group!] : 1);
}

/** Самая дорогая чужая аренда на клетках, куда можно попасть следующим броском (2–12 шагов). */
function danger(game: Game, pid: number): number {
  const s = game.state;
  const pos = game.player(pid).position;
  let worst = 0;
  for (let d = 2; d <= 12; d++) {
    const id = (pos + d) % 40;
    const c = s.cells[id];
    if (!isOwnable(BOARD[id]) || c.owner === null || c.owner === pid || c.mortgaged) continue;
    worst = Math.max(worst, game.rentFor(id, d));
  }
  return worst;
}

/** Сколько держать про запас: у опытного бота — по ситуации на поле, у остальных — по характеру. */
function reserveFor(game: Game, pid: number, ps: Persona, base: number): number {
  if (!ps.smart) return base;
  return Math.round(Math.max(base * 0.4, Math.min(danger(game, pid) * 1.1, base * 3)));
}

/** Улицы, которые бот может заложить без вреда: не из его монополий и не из групп, где он почти собрал. */
function junkCells(game: Game, pid: number): number[] {
  const s = game.state;
  return game
    .ownedBy(pid)
    .filter((id) => {
      if (s.cells[id].mortgaged) return false;
      const g = BOARD[id].group;
      if (!g) return BOARD[id].type === 'utility'; // службы приносят мало — их не жалко
      const ids = groupCells(g);
      if (ids.some((x) => s.cells[x].houses > 0)) return false;
      const mine = ids.filter((x) => s.cells[x].owner === pid).length;
      return mine < ids.length - 1; // одна-две улицы из группы, где до монополии далеко
    })
    .sort((a, b) => BOARD[a].price! - BOARD[b].price!);
}

function tryManage(game: Game, playerId: number, ps: Persona): Action | null {
  const s = game.state;
  const p = game.player(playerId);
  const trade = findTrade(game, playerId, ps);
  if (trade) return trade;
  const reserve = reserveFor(game, playerId, ps, ps.buildReserve);
  const streets = game.ownedBy(playerId).filter((id) => BOARD[id].type === 'property');
  if (ps.buildOrder === 'expensive') streets.sort((a, b) => BOARD[b].price! - BOARD[a].price!);
  else if (ps.buildOrder === 'cheap') streets.sort((a, b) => BOARD[a].price! - BOARD[b].price!);
  else streets.sort((a, b) => buildValue(game, b, ps) - buildValue(game, a, ps));
  // Опытный: сперва доводит все монополии до трёх домов — там самый большой прирост аренды.
  if (ps.smart) streets.sort((a, b) => Number(s.cells[a].houses >= 3) - Number(s.cells[b].houses >= 3));
  const canBuildSomewhere = streets.some((id) => s.cells[id].houses < Math.min(3, ps.maxHouses) && game.ownsGroup(playerId, BOARD[id].group!));
  // Выкупаем заложенное, если денег много (опытный — только когда строить пока нечего).
  if (!(ps.smart && canBuildSomewhere)) {
    for (const id of game.ownedBy(playerId)) {
      if (s.cells[id].mortgaged && p.money - Game.unmortgageCost(BOARD[id]) > ps.unmortgageReserve) {
        const a: Action = { type: 'unmortgage', cell: id };
        if (game.can(playerId, a)) return a;
      }
    }
  }
  for (const id of streets) {
    const h = s.cells[id].houses;
    if (h >= ps.maxHouses) continue;
    if (p.money - BOARD[id].houseCost! < reserve) continue;
    // Придерживает дома: пока в банке их мало, отели не ставит — пусть соперникам не достанется.
    if (ps.hoard && h === 4 && !s.rules?.unlimitedHouses && s.housesLeft <= 12) continue;
    if (ps.noise && chance(game, playerId, 100 + id) < ps.noise / 2) continue;
    const a: Action = { type: 'build', cell: id };
    if (game.can(playerId, a)) return a;
  }
  // Опытный: не хватает на дом в монополии — закладывает ненужную улицу.
  if (ps.smart) {
    const target = streets.find((id) => {
      const h = s.cells[id].houses;
      if (h >= Math.min(3, ps.maxHouses) || !game.ownsGroup(playerId, BOARD[id].group!)) return false;
      if (groupCells(BOARD[id].group!).some((x) => s.cells[x].mortgaged)) return false;
      return Math.min(...groupCells(BOARD[id].group!).map((x) => s.cells[x].houses)) === h; // строить можно здесь
    });
    if (target !== undefined && p.money - BOARD[target].houseCost! < reserve) {
      const need = BOARD[target].houseCost! + reserve - p.money;
      const junk = junkCells(game, playerId);
      const total = junk.reduce((n, id) => n + BOARD[id].price! / 2, 0);
      if (junk.length && total >= need) {
        const a: Action = { type: 'mortgage', cell: junk[0] };
        if (game.can(playerId, a)) return a;
      }
    }
  }
  return null;
}

function raiseMoney(game: Game, playerId: number): Action | null {
  const owned = game.ownedBy(playerId);
  // 1. Продаём дома, начиная с самых застроенных.
  const built = owned
    .filter((id) => game.state.cells[id].houses > 0)
    .sort((a, b) => game.state.cells[b].houses - game.state.cells[a].houses);
  for (const id of built) {
    const a: Action = { type: 'sellHouse', cell: id };
    if (game.can(playerId, a)) return a;
  }
  // 2. Закладываем, начиная с дешёвых и не входящих в монополии.
  const mortgageable = owned
    .filter((id) => !game.state.cells[id].mortgaged)
    .sort((a, b) => {
      const ma = BOARD[a].group && game.ownsGroup(playerId, BOARD[a].group!) ? 1 : 0;
      const mb = BOARD[b].group && game.ownsGroup(playerId, BOARD[b].group!) ? 1 : 0;
      return ma - mb || BOARD[a].price! - BOARD[b].price!;
    });
  for (const id of mortgageable) {
    const a: Action = { type: 'mortgage', cell: id };
    if (game.can(playerId, a)) return a;
  }
  return null;
}

/** Выйти из тюрьмы сразу (картой или штрафом) или пробовать выбросить дубль. */
function leaveJail(game: Game, playerId: number, ps: Persona): boolean {
  const s = game.state;
  const p = game.player(playerId);
  const unowned = s.cells.filter((c, i) => c.owner === null && BOARD[i].price).length;
  switch (ps.jail) {
    case 'always':
      return true;
    case 'never':
      return false;
    case 'early':
      return unowned > 8 && p.money > ps.reserve + 500;
    case 'smart':
      // В начале — выйти и скупать; потом — сидеть и собирать аренду, даже с картой на руках.
      return unowned > 6 && p.money > ps.reserve;
    case 'random':
      return chance(game, playerId, 5) < 0.5;
  }
}

/** Решение бота. Возвращает null, если сейчас действует не этот игрок. */
export function botDecide(game: Game, playerId: number): Action | null {
  const s = game.state;
  if (game.actor() !== playerId || s.phase === 'gameover') return null;
  const p = game.player(playerId);
  const ps = personaOf(game, playerId);

  switch (s.phase) {
    case 'roll': {
      const m = tryManage(game, playerId, ps);
      if (m) return m;
      if (p.inJail && leaveJail(game, playerId, ps)) {
        if (p.jailFreeCards.length) return { type: 'useJailCard' };
        if (p.money >= JAIL_FINE + 200) return { type: 'payJail' };
      }
      return { type: 'roll' };
    }
    case 'buy': {
      const cell = BOARD[p.position];
      const price = cell.price!;
      if (p.money < price) return { type: 'decline' };
      const key = completesSet(game, playerId, cell.id) || (ps.theirWeight > 0 && blocksOpponent(game, playerId, cell.id));
      // Знаток бережёт меньший запас ради «ходовых» улиц.
      const traffic = ps.landingAware && cell.group ? GROUP_TRAFFIC[cell.group] : 1;
      const comfy = p.money - price >= reserveFor(game, playerId, ps, ps.reserve) / (traffic * traffic);
      let want: boolean;
      if (ps.buy === 'all') want = true;
      else if (ps.buy === 'smart') want = comfy || key;
      else want = key || chance(game, playerId, 1) < (comfy ? 0.85 : 0.3);
      return want ? { type: 'buy' } : { type: 'decline' };
    }
    case 'auction': {
      const a = s.auction!;
      const cell = BOARD[a.cell];
      let factor = completesSet(game, playerId, cell.id)
        ? ps.auction[2]
        : ps.theirWeight > 0 && blocksOpponent(game, playerId, cell.id)
          ? ps.auction[1]
          : ps.auction[0];
      if (ps.landingAware && cell.group) factor *= GROUP_TRAFFIC[cell.group];
      if (ps.noise) factor *= 1 + (chance(game, playerId, 3 + a.cell) * 2 - 1) * ps.noise;
      const keep = ps.smart ? Math.min(reserveFor(game, playerId, ps, ps.reserve), 3000) : Math.min(500, ps.reserve);
      const limit = Math.min(Math.floor(cell.price! * factor), p.money - keep);
      const step = Math.max(10, Math.round(cell.price! / 200) * 10);
      const next = a.bid + step;
      return next <= limit ? { type: 'bid', amount: next } : { type: 'pass' };
    }
    case 'debt': {
      const debt = s.debts[0];
      if (p.money >= debt.amount) return { type: 'payDebt' };
      return raiseMoney(game, playerId) ?? { type: 'bankrupt' };
    }
    case 'trade':
      if (botAcceptsTrade(game, playerId, s.trade!)) return { type: 'acceptTrade' };
      return counterOffer(game, playerId, s.trade!) ?? { type: 'rejectTrade' };
    case 'end':
      return tryManage(game, playerId, ps) ?? { type: 'endTurn' };
  }
  return null;
}
