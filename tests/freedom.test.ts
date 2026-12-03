import { describe, expect, it } from 'vitest';
import { BOARD, PROF_BY_ID, SMALL_DEALS, type PropertyCard } from '../src/freedom/data';
import { fsBotDecide, fsBotSell } from '../src/freedom/bot';
import { FsGame } from '../src/freedom/engine';

const setup = (n: number, bots = false) =>
  Array.from({ length: n }, (_, i) => ({ name: `И${i}`, isBot: bots, color: '#000', token: 'car' }));

describe('Финансовая свобода', () => {
  it('у каждого своя профессия, стартовые деньги и положительный поток', () => {
    const g = FsGame.create(setup(4), 1);
    const profs = new Set(g.state.players.map((p) => p.prof));
    expect(profs.size).toBe(4);
    for (const p of g.state.players) {
      expect(p.cash).toBe(PROF_BY_ID[p.prof].savings);
      expect(g.cashflow(p)).toBeGreaterThan(0);
      expect(g.passive(p)).toBe(0);
    }
  });

  it('зарплата начисляется при проходе клетки «Зарплата»', () => {
    const g = FsGame.create(setup(1), 2);
    const p = g.state.players[0];
    const payday = BOARD.indexOf('payday');
    p.position = payday - 1;
    // Подбираем бросок так, чтобы пройти клетку.
    for (let seed = 0; seed < 1000; seed++) {
      const copy = new FsGame(structuredClone({ ...g.state, rng: seed }));
      copy.dispatch(0, { type: 'roll' });
      if (copy.state.players[0].position > payday) {
        g.state.rng = seed;
        break;
      }
    }
    const before = p.cash;
    const cf = g.cashflow(p);
    g.dispatch(0, { type: 'roll' });
    expect(p.cash).toBeGreaterThanOrEqual(before + cf - 400000); // могли попасть на траты после зарплаты
    expect(g.drainEvents().some((e) => e.kind === 'money' && e.why === 'Зарплата')).toBe(true);
  });

  it('покупка недвижимости увеличивает пассивный доход, продажа на рынке гасит ипотеку', () => {
    const g = FsGame.create(setup(1), 3);
    const s = g.state;
    const p = s.players[0];
    p.cash = 1000000;
    s.phase = 'dealChoice';
    s.decks.small.order = ['s15', ...s.decks.small.order.filter((x) => x !== 's15')];
    s.decks.small.index = 0;
    const card = SMALL_DEALS.find((c) => c.id === 's15') as PropertyCard;
    g.dispatch(0, { type: 'chooseDeal', size: 'small' });
    g.dispatch(0, { type: 'buy' });
    expect(g.passive(p)).toBe(card.cashflow);
    expect(p.cash).toBe(1000000 - card.down);
    // Рынок: покупатель на студию за 7 000 000.
    s.phase = 'end';
    g.dispatch(0, { type: 'endTurn' });
    s.card = { deck: 'market', card: { id: 'm2', kind: 'sell', types: ['studio'], price: 7000000, text: '' } };
    s.phase = 'market';
    const uid = p.assets[0].uid;
    g.dispatch(0, { type: 'sell', uid });
    expect(p.assets.length).toBe(0);
    expect(p.cash).toBe(1000000 - card.down + 7000000 - (card.cost - card.down));
  });

  it('нехватка денег на траты — автоматический кредит банка', () => {
    const g = FsGame.create(setup(1), 4);
    const p = g.state.players[0];
    p.cash = 1000;
    g.state.phase = 'roll';
    p.position = BOARD.indexOf('doodad') - 1;
    for (let seed = 0; seed < 1000; seed++) {
      const copy = new FsGame(structuredClone({ ...g.state, rng: seed }));
      copy.dispatch(0, { type: 'roll' });
      if (BOARD[copy.state.players[0].position] === 'doodad') {
        g.state.rng = seed;
        break;
      }
    }
    g.dispatch(0, { type: 'roll' });
    expect(p.cash).toBeGreaterThanOrEqual(0);
  });

  it('пассивный доход больше расходов — игрок вырывается из гонки и побеждает', () => {
    const g = FsGame.create(setup(2), 5);
    const p = g.state.players[0];
    p.assets.push({ uid: 'x', kind: 'property', group: 'business', type: 'biz', name: 'Тест', cost: 1, down: 1, debt: 0, cashflow: g.expenses(p) - 1 });
    p.cash = 10000000;
    g.dispatch(0, { type: 'payDebt', id: p.debts[0].id });
    expect(g.state.phase).toBe('gameover');
    expect(g.state.winner).toBe(0);
  });

  it('боты доигрывают партию до свободы', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const g = FsGame.create(setup(3, true), seed);
      let steps = 0;
      while (g.state.phase !== 'gameover' && steps < 20000) {
        for (const pl of g.state.players) {
          const sell = fsBotSell(g, pl.id);
          if (sell) g.dispatch(pl.id, sell);
        }
        if ((g.state.phase as string) === 'gameover') break;
        const a = fsBotDecide(g, g.state.current)!;
        expect(a).not.toBeNull();
        g.dispatch(g.state.current, a);
        g.drainEvents();
        steps++;
        for (const pl of g.state.players) expect(pl.cash).toBeGreaterThanOrEqual(0);
      }
      expect(g.state.phase).toBe('gameover');
      expect(() => JSON.parse(JSON.stringify(g.state))).not.toThrow();
    }
  });
});
