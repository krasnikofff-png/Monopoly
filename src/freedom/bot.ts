// Боты «Финансовой свободы»: покупают сделки с хорошей окупаемостью, продают дорого,
// не залезают в лишние долги.
import { LOAN_STEP, STOCKS, type DealCard } from './data';
import type { FsAction, FsGame, FsPlayer, StockAsset } from './engine';

/** Годовая доходность сделки на вложенные деньги. */
function roi(card: DealCard): number {
  if (card.kind === 'stock') return card.dividend ? (card.dividend * 12) / card.price : 0;
  return card.down > 0 ? (card.cashflow * 12) / card.down : card.cashflow > 0 ? 9 : 0;
}

/** Подушка: бот старается держать не меньше месячных расходов. */
function cushion(game: FsGame, p: FsPlayer): number {
  return game.expenses(p);
}

function roundUp(n: number): number {
  return Math.ceil(n / LOAN_STEP) * LOAN_STEP;
}

/** Решение бота, чей сейчас ход. */
export function fsBotDecide(game: FsGame, pid: number): FsAction | null {
  const s = game.state;
  if (s.current !== pid || s.phase === 'gameover') return null;
  const p = game.player(pid);

  switch (s.phase) {
    case 'roll': {
      // Гасим дорогой банковский кредит, если денег с запасом.
      const spare = p.cash - cushion(game, p) * 2;
      if (p.bankLoan > 0 && spare >= LOAN_STEP) {
        return { type: 'repayLoan', amount: Math.min(p.bankLoan, Math.floor(spare / LOAN_STEP) * LOAN_STEP) };
      }
      // Гасим долг с самым большим платежом относительно суммы, если хватает с запасом.
      const best = [...p.debts].sort((a, b) => b.payment / b.debt - a.payment / a.debt)[0];
      if (best && best.payment / best.debt >= 0.025 && p.cash - best.debt >= cushion(game, p) * 3) return { type: 'payDebt', id: best.id };
      return { type: 'roll' };
    }
    case 'dealChoice': {
      // Крупная сделка — если хватает денег на типичный взнос (с учётом кредита до разумного предела).
      const canBig = p.cash + game.cashflow(p) * 6 >= 1500000;
      return { type: 'chooseDeal', size: canBig ? 'big' : 'small' };
    }
    case 'deal': {
      const c = s.card!;
      if (c.deck !== 'small' && c.deck !== 'big') return { type: 'done' };
      const card = c.card;
      if (card.kind === 'stock') {
        // Своё продаём, если цена в верхней части диапазона и выше покупки.
        const mine = p.assets.find((a): a is StockAsset => a.kind === 'stock' && a.symbol === card.symbol);
        if (mine && card.min !== card.max && card.price > mine.avg && card.price >= card.min + (card.max - card.min) * 0.6) {
          return { type: 'sell', uid: mine.uid };
        }
        const cheap = card.min === card.max ? roi(card) >= 0.12 : card.price <= card.min + (card.max - card.min) * 0.3;
        if (cheap) {
          const budget = p.cash - cushion(game, p);
          const qty = Math.floor(budget / card.price);
          const n = Math.min(qty, Math.max(1, Math.floor((STOCKS[card.symbol]?.dividend ? 2000000 : 800000) / card.price)));
          if (n > 0 && !s.responded.includes(pid)) {
            s.responded.push(pid);
            return { type: 'buy', qty: n };
          }
        }
        return { type: 'done' };
      }
      if (card.cashflow <= 0 && card.type !== 'land') return { type: 'pass' };
      // Земля без дохода — только если деньги лишние.
      if (card.type === 'land') return p.cash - card.down >= cushion(game, p) * 4 ? { type: 'buy' } : { type: 'pass' };
      const r = roi(card);
      if (r < 0.25) return { type: 'pass' };
      if (p.cash - card.down >= cushion(game, p)) return { type: 'buy' };
      // Не хватает — берём кредит, если сделка окупает проценты с запасом.
      const need = roundUp(card.down + cushion(game, p) - p.cash);
      const extraPayment = need * 0.1;
      if (card.cashflow > extraPayment * 1.3 && game.cashflow(p) + card.cashflow - extraPayment > 0) return { type: 'takeLoan', amount: need };
      return { type: 'pass' };
    }
    case 'market':
      return { type: 'done' };
    case 'charity': {
      const amount = game.income(p) * 0.1;
      return p.cash - amount >= cushion(game, p) * 2 ? { type: 'donate' } : { type: 'skipCharity' };
    }
    case 'end':
      return { type: 'endTurn' };
  }
  return null;
}

/**
 * Ответ бота на карточку рынка или акций, кто бы ни ходил: что продать.
 * Возвращает действие продажи или null.
 */
export function fsBotSell(game: FsGame, pid: number): FsAction | null {
  const s = game.state;
  if (s.responded.includes(pid)) return null;
  const p = game.player(pid);
  for (const { asset, price } of game.sellable(p)) {
    if (asset.kind === 'stock') {
      const info = STOCKS[asset.symbol];
      if (info && info.min !== info.max && price > asset.avg && price >= info.min + (info.max - info.min) * 0.6) return { type: 'sell', uid: asset.uid };
      continue;
    }
    // Недвижимость/бизнес: продаём, если на руки придёт заметно больше вложенного.
    const gain = price - asset.debt;
    const payback = asset.cashflow > 0 ? gain / (asset.cashflow * 12) : Infinity;
    if (gain >= asset.down * 2.5 || (asset.cashflow <= 0 && gain > asset.down) || payback > 6) return { type: 'sell', uid: asset.uid };
  }
  return null;
}
