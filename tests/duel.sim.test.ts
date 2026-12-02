import { botDecide } from '../src/engine/bot';
import { Game } from '../src/engine/game';
import { it } from 'vitest';
import { PERSONAS } from '../src/engine/personas';

declare const process: { env: Record<string, string | undefined> };

// Дуэли характеров: SIM=1 WHO=arkady,marina VS=mikhalych npx vitest run tests/duel.sim.test.ts
it.runIf(process.env.SIM)('дуэли', () => {
  const who = (process.env.WHO ?? 'professor').split(',');
  const vs = process.env.VS ?? 'mikhalych';
  // Пробные правки характера: OVR='{"smart":false}'
  if (process.env.OVR) for (const id of who) Object.assign(PERSONAS.find((p) => p.id === id)!, JSON.parse(process.env.OVR));
  for (const id of who) {
    let wins = 0;
    let done = 0;
    for (let k = 0; k < Number(process.env.N ?? 60); k++) {
      const order = k % 2 ? [id, vs] : [vs, id];
      const g = Game.create(order.map((style, i) => ({ name: style + i, isBot: true, style })), 9000 + k);
      let steps = 0;
      while (g.state.phase !== 'gameover' && steps < 15000) {
        const a = g.actor();
        g.dispatch(a, botDecide(g, a)!);
        steps++;
      }
      if (g.state.phase !== 'gameover') continue;
      done++;
      if (g.state.winner === order.indexOf(id)) wins++;
    }
    console.log(`DUEL ${id.padEnd(12)} vs ${vs} ${process.env.OVR ?? ''}: ${wins}/${done}`);
  }
}, 3000000);
