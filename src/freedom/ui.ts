// Интерфейс «Финансовой свободы»: меню, поле-кольцо, карточки, финансовый отчёт, боты, сохранения.
import { PLAYER_COLORS, PLAYER_TOKENS } from '../engine/game';
import { confetti } from '../ui/fx';
import { Sound, type SoundName } from '../ui/sound';
import { normalizeToken, tokenSvg } from '../ui/tokens';
import { fsBotDecide, fsBotSell } from './bot';
import { BOARD, CELL_INFO, LOAN_STEP, MAX_CHILDREN, PROF_BY_ID, type DealCard } from './data';
import { FsError, FsGame, money, type FsAction, type FsEvent, type FsPlayer, type FsState } from './engine';

interface SetupRow {
  name: string;
  isBot: boolean;
  token: string;
}

interface SavedMeta {
  id: string;
  savedAt: string;
  turn: number;
  players: { name: string; token: string; color: string }[];
  finished: boolean;
}

const SETUP_KEY = 'fs-setup-v1';
const INDEX_KEY = 'fs-games-v1';
const LAST_KEY = 'fs-last';
const gameKey = (id: string) => `fs-game-v1-${id}`;
const BOT_DELAY = 750;
const STEP_MS = 160;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function ls<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function lsSet(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function lsDel(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

/** Клетки 7×7 по периметру: сверху слева по часовой стрелке. */
function gridPos(i: number): [row: number, col: number] {
  if (i <= 6) return [1, i + 1];
  if (i <= 12) return [i - 5, 7];
  if (i <= 18) return [7, 7 - (i - 12)];
  return [7 - (i - 18), 1];
}

function short(n: number): string {
  const a = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  if (a >= 1_000_000) return `${sign}${(a / 1_000_000).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} млн`;
  if (a >= 1000) return `${sign}${Math.round(a / 1000).toLocaleString('ru-RU')} тыс.`;
  return `${sign}${a}`;
}

type Notice = { title: string; text: string; tone: 'good' | 'bad' | 'info'; player?: number };

export class FsApp {
  private root: HTMLElement;
  private onHub: () => void;
  private setup: SetupRow[];
  private game: FsGame | null = null;
  private gameId: string | null = null;
  private modal: string | null = null;
  private busy = false;
  private shownPos: number[] = [];
  private notice: Notice | null = null;
  private noticeDone: (() => void) | null = null;
  private holder: number | null = null;
  private botTimer: number | null = null;
  private qty = 0;
  private toast: string | null = null;
  private toastTimer: number | null = null;
  private sound = new Sound();
  private gen = 0;

  constructor(root: HTMLElement, onHub: () => void) {
    this.root = root;
    this.onHub = onHub;
    this.setup = ls<SetupRow[]>(SETUP_KEY, []);
    if (this.setup.length < 1 || this.setup.length > 6) {
      this.setup = [
        { name: 'Игрок', isBot: false, token: 'car' },
        { name: 'Бот Олег', isBot: true, token: 'duck' },
        { name: 'Бот Ника', isBot: true, token: 'dog' },
      ];
    }
    this.fixTokens();
    root.addEventListener('click', (e) => this.onClick(e));
    root.addEventListener('input', (e) => {
      const t = e.target as HTMLInputElement;
      if (t.dataset.name !== undefined) {
        this.setup[Number(t.dataset.name)].name = t.value;
        lsSet(SETUP_KEY, this.setup);
      }
    });
    // После вылета или перезапуска — сразу в незаконченную партию.
    const last = ls<string | null>(LAST_KEY, null);
    if (last && this.open(last)) return;
    this.renderMenu();
  }

  // ——————————————— Сохранения ———————————————

  private index(): SavedMeta[] {
    const list = ls<SavedMeta[]>(INDEX_KEY, []);
    return Array.isArray(list) ? list : [];
  }

  private save(): void {
    if (!this.game || !this.gameId) return;
    const s = this.game.state;
    const meta: SavedMeta = {
      id: this.gameId,
      savedAt: new Date().toISOString(),
      turn: s.turn,
      players: s.players.map((p) => ({ name: p.name, token: p.token, color: p.color })),
      finished: s.phase === 'gameover',
    };
    let ok = lsSet(gameKey(this.gameId), s);
    if (!ok) {
      // Мало места — убираем законченные партии.
      for (const m of this.index()) if (m.finished && m.id !== this.gameId) lsDel(gameKey(m.id));
      lsSet(INDEX_KEY, this.index().filter((m) => !m.finished || m.id === this.gameId));
      ok = lsSet(gameKey(this.gameId), s);
    }
    lsSet(INDEX_KEY, [meta, ...this.index().filter((m) => m.id !== this.gameId)].slice(0, 30));
    if (s.phase === 'gameover') lsDel(LAST_KEY);
    else lsSet(LAST_KEY, this.gameId);
    if (!ok) this.showToast('⚠ Память телефона заполнена — партия могла не сохраниться');
  }

  private open(id: string): boolean {
    const st = ls<FsState | null>(gameKey(id), null);
    if (!st || st.game !== 'freedom' || st.phase === 'gameover') return false;
    this.start(new FsGame(st), id);
    return true;
  }

  // ——————————————— Меню ———————————————

  private fixTokens(): void {
    const used = new Set<string>();
    for (const r of this.setup) {
      const t = normalizeToken(r.token);
      r.token = used.has(t) ? '' : t;
      if (r.token) used.add(r.token);
    }
    for (const r of this.setup) {
      if (!r.token) {
        r.token = PLAYER_TOKENS.find((t) => !used.has(t))!;
        used.add(r.token);
      }
    }
  }

  private renderMenu(): void {
    this.game = null;
    const saved = this.index().filter((m) => !m.finished);
    const humans = this.setup.filter((r) => !r.isBot).length;
    this.root.innerHTML = `
      <div class="menu fs">
        <button class="hub-back" data-act="hub">← Все игры</button>
        <div class="logo fs-logo"><span>ФИНАНСОВАЯ</span><b>СВОБОДА</b></div>
        <div class="fs-lead">Выберитесь из гонки «зарплата — расходы»: покупайте активы, пока пассивный доход не станет больше расходов.</div>
        ${
          saved.length
            ? `<div class="menu-card"><div class="menu-title">Ваши партии</div>${saved
                .map(
                  (m) => `<div class="fs-saved"><button class="fs-cont" data-act="continue" data-id="${esc(m.id)}">
                    <span>${m.players.map((p) => `<i class="fs-mini" style="--pc:${esc(p.color)}">${tokenSvg(p.token, p.color)}</i>`).join('')}</span>
                    <b>${m.players.map((p) => esc(p.name)).join(', ')}</b>
                    <small>Ход ${m.turn} · ${new Date(m.savedAt).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</small>
                  </button><button class="del" data-act="hide" data-id="${esc(m.id)}" aria-label="Убрать">✕</button></div>`,
                )
                .join('')}</div>`
            : ''
        }
        <div class="menu-card">
          <div class="menu-title">Игроки</div>
          <div class="setup-list">
            ${this.setup
              .map(
                (r, i) => `<div class="setup-row" style="--pc:${PLAYER_COLORS[i]}">
                <button class="tok tokpick" data-act="nextToken" data-id="${i}" aria-label="Сменить фишку">${tokenSvg(r.token, PLAYER_COLORS[i])}</button>
                <input data-name="${i}" maxlength="14" value="${esc(r.name)}" />
                <button class="kind ${r.isBot ? 'bot' : 'human'}" data-act="toggleKind" data-id="${i}">${r.isBot ? '🤖' : '🙂 Человек'}</button>
                <button class="del" data-act="removePlayer" data-id="${i}" ${this.setup.length <= 1 ? 'disabled' : ''}>✕</button>
              </div>`,
              )
              .join('')}
          </div>
          ${this.setup.length < 6 ? `<button class="btn ghost" data-act="addPlayer">＋ Добавить игрока</button>` : ''}
          <div class="hint">Профессии раздаются случайно. ${humans > 1 ? `Людей: ${humans} — ходите по очереди, передавая телефон.` : humans === 0 ? 'Нужен хотя бы один человек.' : ''}</div>
          <button class="btn big green" data-act="new" ${humans === 0 ? 'disabled' : ''}>Новая игра</button>
          <button class="btn ghost" data-act="rules">Как играть</button>
        </div>
        ${this.modal === 'rules' ? `<div class="overlay"><div class="modal">${this.rulesHtml()}</div></div>` : ''}
        ${this.modal?.startsWith('hide:') ? `<div class="overlay"><div class="modal"><h3>Убрать партию?</h3><div class="msg">Её нельзя будет продолжить.</div>
          <button class="btn red" data-act="hideYes" data-id="${esc(this.modal.slice(5))}">Убрать</button><button class="btn ghost" data-act="close">Отмена</button></div></div>` : ''}
      </div>`;
  }

  private rulesHtml(): string {
    return `<h3>Как играть</h3>
      <div class="fs-rules">
        <p><b>Цель.</b> Сделать так, чтобы <b>пассивный доход</b> (аренда, бизнес, дивиденды) стал больше всех ежемесячных <b>расходов</b>. Кто первый — вырвался из гонки и победил.</p>
        <p><b>Ход.</b> Бросаете кубик и идёте по кругу.</p>
        <p>💰 <b>Зарплата</b> — проходя клетку, получаете денежный поток: доход минус расходы.</p>
        <p>💡 <b>Сделка</b> — берёте малую или крупную сделку: акции, квартиру, бизнес. Покупать необязательно. Не хватает на взнос — берите кредит (10% в месяц).</p>
        <p>📊 <b>Рынок</b> — покупатели на ваши активы. Продать можно в любой ход, если есть подходящее.</p>
        <p>🛍️ <b>Траты</b> — непредвиденные расходы. 👶 <b>Ребёнок</b> — расходы растут. 📦 <b>Увольнение</b> — платите месячные расходы и пропускаете 2 хода. ❤️ <b>Добро</b> — пожертвуйте 10% дохода и 3 хода ходите на двух кубиках.</p>
        <p>📒 В «Финансах» видно всё: доходы, расходы, активы и долги. Там же можно погасить кредиты — расходы станут меньше.</p>
        <p>Если денежный поток уходит в минус и денег нет — банкротство: банк забирает активы.</p>
      </div>
      <button class="btn green" data-act="close">Понятно</button>`;
  }

  private newGame(): void {
    const humans = this.setup.filter((r) => !r.isBot);
    if (!humans.length) return;
    this.fixTokens();
    lsSet(SETUP_KEY, this.setup);
    const rows = this.setup.map((r, i) => ({
      name: r.name.trim().slice(0, 14) || `Игрок ${i + 1}`,
      isBot: r.isBot,
      color: PLAYER_COLORS[i],
      token: r.token,
    }));
    // Очерёдность — жребий.
    for (let i = rows.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rows[i], rows[j]] = [rows[j], rows[i]];
    }
    const id = `fs-${Date.now().toString(36)}`;
    this.start(FsGame.create(rows), id);
    this.modal = 'profs';
    this.save();
    this.render();
  }

  private start(game: FsGame, id: string): void {
    this.gen++;
    this.game = game;
    this.gameId = id;
    this.shownPos = game.state.players.map((p) => p.position);
    this.modal = null;
    this.notice = null;
    this.busy = false;
    this.holder = null;
    this.render();
    this.scheduleBot();
  }

  // ——————————————— Игра: отрисовка ———————————————

  private me(): number {
    const g = this.game!;
    const cur = g.player(g.state.current);
    if (!cur.isBot) return cur.id;
    if (this.holder !== null) return this.holder;
    return g.state.players.find((p) => !p.isBot)?.id ?? 0;
  }

  private humans(): FsPlayer[] {
    return this.game!.state.players.filter((p) => !p.isBot);
  }

  private needsHandoff(): boolean {
    const g = this.game!;
    const cur = g.player(g.state.current);
    if (cur.isBot || this.humans().length < 2 || this.modal === 'profs' || g.state.phase === 'gameover') return false;
    return this.holder !== cur.id;
  }

  private render(): void {
    const g = this.game;
    if (!g) return this.renderMenu();
    const s = g.state;
    const me = this.me();
    const handoff = this.needsHandoff();
    this.root.innerHTML = `
      <div class="fs-game">
        <header class="hdr">
          <button class="hbtn" data-act="settings" aria-label="Меню">☰</button>
          <div class="logo hdr-logo fs-logo"><span>ФИНАНСОВАЯ</span><b>СВОБОДА</b></div>
          <button class="hbtn" data-act="sound" aria-label="Звук">${this.sound.enabled ? '🔊' : '🔇'}</button>
        </header>
        <div class="fs-players">${s.players.map((p) => this.chipHtml(p)).join('')}</div>
        <div class="fs-board">
          ${BOARD.map((_, i) => this.cellHtml(i)).join('')}
          <div class="fs-center">${this.centerHtml()}</div>
        </div>
        <div class="fs-action">${this.actionHtml()}</div>
        <nav class="fs-nav">
          <button data-act="finance" data-id="${me}">📒 Финансы</button>
          <button data-act="bank">🏦 Банк</button>
          <button data-act="log">📜 Журнал</button>
        </nav>
        ${handoff ? this.handoffHtml() : this.modalHtml()}
        ${this.toast ? `<div class="toast">${esc(this.toast)}</div>` : ''}
      </div>`;
  }

  private chipHtml(p: FsPlayer): string {
    const g = this.game!;
    const cur = g.state.current === p.id;
    const prof = PROF_BY_ID[p.prof];
    const prog = g.progress(p);
    return `<button class="fs-chip ${cur ? 'cur' : ''}" data-act="finance" data-id="${p.id}" style="--pc:${p.color}">
      ${cur ? '<span class="fs-turn">ход</span>' : ''}
      <span class="fs-chip-top">${tokenSvg(p.token, p.color)}<b>${esc(p.name)}</b></span>
      <span class="fs-chip-prof">${prof.emoji} ${esc(prof.name)}</span>
      <span class="fs-cash">${short(p.cash)} ₽</span>
      <span class="fs-bar"><i style="width:${prog}%"></i></span>
      <span class="fs-free">свобода ${prog}%</span>
    </button>`;
  }

  private cellHtml(i: number): string {
    const t = BOARD[i];
    const info = CELL_INFO[t];
    const [r, c] = gridPos(i);
    const here = this.game!.state.players.filter((p) => this.shownPos[p.id] === i);
    return `<div class="fs-cell t-${t}" style="grid-row:${r};grid-column:${c};--cc:${info.color}" title="${esc(info.hint)}">
      <span class="fs-ce">${info.emoji}</span><span class="fs-cn">${esc(info.name)}</span>
      ${here.length ? `<span class="fs-toks n${here.length}">${here.map((p) => `<i class="fs-tok ${p.id === this.game!.state.current ? 'cur' : ''}" style="--pc:${p.color}">${tokenSvg(p.token, p.color)}</i>`).join('')}</span>` : ''}
    </div>`;
  }

  private centerHtml(): string {
    const g = this.game!;
    const s = g.state;
    if (this.notice) {
      const n = this.notice;
      const who = n.player !== undefined ? g.player(n.player) : null;
      return `<div class="fs-notice tone-${n.tone}">
        <span class="npill">${esc(n.title)}</span>
        ${who ? `<div class="fs-nwho">${tokenSvg(who.token, who.color)}<b>${esc(who.name)}</b></div>` : ''}
        <div class="ntext">${esc(n.text)}</div>
        <button class="btn green" data-act="noticeOk">OK</button>
      </div>`;
    }
    const c = s.card;
    if (c) return this.cardHtml();
    const dice = s.dice ? `<div class="fs-dice">${s.dice.map((d) => `<span>${'⚀⚁⚂⚃⚄⚅'[d - 1]}</span>`).join('')}</div>` : '';
    const p = g.player(s.current);
    const cell = CELL_INFO[BOARD[p.position]];
    return `<div class="fs-idle">${dice}<div class="fs-where">${esc(p.name)}: ${cell.emoji} ${esc(cell.name)}</div><div class="fs-where-hint">${esc(cell.hint)}</div></div>`;
  }

  private cardHtml(): string {
    const c = this.game!.state.card!;
    if (c.deck === 'doodad') {
      const d = c.card;
      return `<div class="fs-card doodad"><span class="fs-deck">🛍️ Траты</span><b class="fs-cname">${esc(d.name)}</b>
        ${d.credit ? `<div class="fs-row"><span>В кредит, платёж</span><b>${money(d.credit.payment)}/мес</b></div>` : `<div class="fs-big neg">−${money(d.amount)}</div>`}</div>`;
    }
    if (c.deck === 'market') {
      return `<div class="fs-card market"><span class="fs-deck">📊 Рынок</span><div class="fs-ctext">${esc(c.card.text)}</div></div>`;
    }
    const d: DealCard = c.card;
    const deck = c.deck === 'small' ? '💡 Малая сделка' : '💼 Крупная сделка';
    if (d.kind === 'stock') {
      return `<div class="fs-card deal"><span class="fs-deck">${deck}</span><b class="fs-cname">${esc(d.name)}</b>
        <div class="fs-ctext">${esc(d.text)}</div>
        <div class="fs-row"><span>Цена бумаги</span><b>${money(d.price)}</b></div>
        ${d.min !== d.max ? `<div class="fs-row"><span>Обычно</span><b>${money(d.min)} – ${money(d.max)}</b></div>` : ''}
        ${d.dividend ? `<div class="fs-row"><span>Доход с бумаги</span><b class="pos">+${money(d.dividend)}/мес</b></div>` : ''}</div>`;
    }
    return `<div class="fs-card deal"><span class="fs-deck">${deck}</span><b class="fs-cname">${esc(d.name)}</b>
      <div class="fs-ctext">${esc(d.text)}</div>
      <div class="fs-row"><span>Цена</span><b>${money(d.cost)}</b></div>
      <div class="fs-row"><span>Взнос</span><b>${money(d.down)}</b></div>
      ${d.cost > d.down ? `<div class="fs-row"><span>${d.group === 'business' ? 'Долг' : 'Ипотека'}</span><b>${money(d.cost - d.down)}</b></div>` : ''}
      <div class="fs-row"><span>Доход</span><b class="${d.cashflow >= 0 ? 'pos' : 'neg'}">${d.cashflow >= 0 ? '+' : ''}${money(d.cashflow)}/мес</b></div></div>`;
  }

  /** Кнопки под полем для того, кто сейчас ходит. */
  private actionHtml(): string {
    const g = this.game!;
    const s = g.state;
    const p = g.player(s.current);
    if (s.phase === 'gameover') return `<button class="btn green big" data-act="showWin">Итоги партии</button>`;
    if (this.notice) return `<div class="fs-wait">Смотрите, что произошло…</div>`;
    if (this.busy) return `<div class="fs-wait">${esc(p.name)} ходит…</div>`;
    const sells = this.sellListHtml();
    if (p.isBot) return `${sells}<div class="fs-wait">Ход бота: ${esc(p.name)}…</div>`;
    const btn = (act: string, label: string, cls = 'green', extra = '') => `<button class="btn ${cls}" data-act="${act}" ${extra}>${label}</button>`;
    switch (s.phase) {
      case 'roll':
        return p.skip > 0
          ? `<div class="fs-why">📦 ${esc(p.name)} ищет работу — ход пропускается</div>${btn('roll', 'Пропустить ход', 'yellow big')}`
          : `<div class="fs-why">🎲 Ход: ${esc(p.name)}${p.charity ? ' · два кубика' : ''}</div>${btn('roll', p.charity ? 'Бросить два кубика' : 'Бросить кубик', 'green big')}`;
      case 'dealChoice':
        return `<div class="fs-why">💡 Сделка! Какую берёте?</div>
          <div class="row">${btn('chooseSmall', 'Малая<small>до ~250 тыс.</small>', 'blue')}${btn('chooseBig', 'Крупная<small>от 500 тыс.</small>', 'blue')}</div>`;
      case 'deal': {
        const d = (s.card!.card as DealCard)!;
        if (d.kind === 'stock') {
          const max = Math.floor(p.cash / d.price);
          if (this.qty > max) this.qty = max;
          return `${sells}<div class="fs-qty">
              <button data-act="qty" data-d="-100">−100</button><button data-act="qty" data-d="-10">−10</button>
              <span><b>${this.qty}</b> шт.<small>${money(this.qty * d.price)}</small></span>
              <button data-act="qty" data-d="10">+10</button><button data-act="qty" data-d="100">+100</button>
              <button data-act="qtyMax">все</button>
            </div>
            <div class="row">${btn('done', 'Готово', 'ghost')}${btn('buyStock', `Купить ${this.qty} шт.`, 'green', this.qty ? '' : 'disabled')}</div>
            <div class="hint">На руках ${money(p.cash)} — хватит на ${max} шт.</div>`;
        }
        const enough = p.cash >= d.down;
        const need = Math.ceil((d.down - p.cash) / LOAN_STEP) * LOAN_STEP;
        return `<div class="row">${btn('pass', 'Пропустить', 'ghost')}${btn('buy', `Купить за ${short(d.down)} ₽`, 'green', enough ? '' : 'disabled')}</div>
          ${enough ? '' : `<div class="hint">Не хватает ${money(d.down - p.cash)}.</div>${btn('loanFor', `🏦 Взять кредит ${money(need)} (+${money(need / 10)}/мес)`, 'yellow', `data-amount="${need}"`)}`}`;
      }
      case 'market':
        return `${sells || '<div class="hint">Подходящих активов ни у кого нет.</div>'}${btn('done', 'Дальше', 'green')}`;
      case 'charity': {
        const amount = Math.round(g.income(p) * 0.1);
        return `<div class="fs-why">❤️ Пожертвовать 10% дохода — ${money(amount)}? Следующие 3 хода будете бросать два кубика.</div>
          <div class="row">${btn('skipCharity', 'Нет', 'ghost')}${btn('donate', 'Пожертвовать', 'green', p.cash >= amount ? '' : 'disabled')}</div>`;
      }
      case 'end':
        return `${btn('endTurn', 'Завершить ход', 'green big')}`;
    }
    return '';
  }

  /** Кто что может продать по текущей карточке (любой игрок, не только тот, кто ходит). */
  private sellListHtml(): string {
    const g = this.game!;
    const rows: string[] = [];
    for (const pl of g.state.players) {
      for (const { asset, price } of g.sellable(pl)) {
        const got = asset.kind === 'stock' ? asset.shares * price : price - asset.debt;
        const what = asset.kind === 'stock' ? `${asset.shares} шт. «${asset.name}»` : `«${asset.name}»`;
        rows.push(`<div class="fs-sell" style="--pc:${pl.color}">${tokenSvg(pl.token, pl.color)}
          <span><b>${esc(pl.name)}</b>: ${esc(what)}<small>на руки ${money(got)}</small></span>
          ${pl.isBot ? '' : `<button class="btn yellow" data-act="sell" data-id="${pl.id}" data-uid="${asset.uid}">Продать</button>`}</div>`);
      }
    }
    return rows.length ? `<div class="fs-sells"><div class="fs-sells-h">Можно продать:</div>${rows.join('')}</div>` : '';
  }

  private handoffHtml(): string {
    const p = this.game!.player(this.game!.state.current);
    return `<div class="overlay locked"><div class="modal handoff" style="--pc:${p.color}">
      <div class="big-token">${tokenSvg(p.token, p.color)}</div>
      <div class="msg">Передайте телефон</div>
      <div class="msg big">${esc(p.name)}</div>
      <div class="why why-turn">🎲 Ваш ход</div>
      <button class="btn big green" data-act="ready">Поехали!</button>
    </div></div>`;
  }

  private modalHtml(): string {
    const g = this.game!;
    if (!this.modal) return '';
    let body = '';
    if (this.modal === 'profs') {
      body = `<h3>💼 Ваши профессии</h3><div class="hint">Порядок ходов — по жребию, профессии — случайно.</div>
        <div class="fs-profs">${g.state.players
          .map((p, i) => {
            const pr = PROF_BY_ID[p.prof];
            return `<div class="fs-prof" style="--pc:${p.color};animation-delay:${0.2 + i * 0.25}s">
              <b>${i + 1}</b>${tokenSvg(p.token, p.color)}<span><b>${esc(p.name)}</b><small>${pr.emoji} ${esc(pr.name)} · зарплата ${short(pr.salary)} ₽ · поток ${short(g.cashflow(p))} ₽</small></span></div>`;
          })
          .join('')}</div>
        <button class="btn green big" data-act="close">Начать</button>`;
    } else if (this.modal.startsWith('fin:')) {
      body = this.financeHtml(Number(this.modal.slice(4)));
    } else if (this.modal === 'bank') {
      body = this.bankHtml();
    } else if (this.modal === 'log') {
      body = `<h3>Журнал</h3><div class="log">${g.state.log
        .slice(-60)
        .reverse()
        .map((l) => `<div>${esc(l)}</div>`)
        .join('')}</div><button class="btn blue" data-act="close">Закрыть</button>`;
    } else if (this.modal === 'settings') {
      body = `<h3>Меню</h3>
        <button class="btn blue" data-act="rulesIn">Как играть</button>
        <button class="btn blue" data-act="menu">Выйти в меню игры</button>
        <button class="btn blue" data-act="hub">← Все игры</button>
        <button class="btn ghost" data-act="close">Закрыть</button>`;
    } else if (this.modal === 'rules') {
      body = this.rulesHtml();
    } else if (this.modal === 'win') {
      body = this.winHtml();
    }
    return `<div class="overlay"><div class="modal">${body}</div></div>`;
  }

  private financeHtml(pid: number): string {
    const g = this.game!;
    const p = g.player(pid);
    const pr = PROF_BY_ID[p.prof];
    const mine = pid === g.state.current && !p.isBot && g.state.phase !== 'gameover';
    const row = (label: string, value: number, cls = '') => `<div class="fs-row ${cls}"><span>${label}</span><b>${money(value)}</b></div>`;
    const income = [
      row('Зарплата', pr.salary),
      ...p.assets.map((a) =>
        a.kind === 'stock'
          ? a.dividend
            ? row(`${esc(a.name)} (${a.shares} шт.)`, a.shares * a.dividend)
            : ''
          : row(esc(a.name), a.cashflow),
      ),
    ].join('');
    const exp = [
      row('Налоги', pr.tax),
      row('Прочие расходы', pr.other),
      p.children ? row(`Дети (${p.children} × ${short(pr.perChild)})`, p.children * pr.perChild) : '',
      ...p.debts.map((d) => row(esc(d.name), d.payment)),
      p.bankLoan ? row('Кредит банка (10%)', g.loanPayment(p)) : '',
    ].join('');
    const assets = p.assets.length
      ? p.assets
          .map((a) =>
            a.kind === 'stock'
              ? `<div class="fs-asset"><b>${esc(a.name)}</b><span>${a.shares} шт. · куплено по ${money(a.avg)}</span></div>`
              : `<div class="fs-asset"><b>${esc(a.name)}</b><span>цена ${short(a.cost)} · ${a.debt ? `долг ${short(a.debt)} · ` : ''}доход ${short(a.cashflow)}/мес</span></div>`,
          )
          .join('')
      : '<div class="empty">Пока нет — ищите сделки на клетках «Сделка»</div>';
    const debts = p.debts.length
      ? p.debts
          .map(
            (d) => `<div class="fs-asset"><b>${esc(d.name)}</b><span>${money(d.debt)} · платёж ${money(d.payment)}/мес</span>
              ${mine ? `<button class="btn yellow sm" data-act="payDebt" data-debt="${esc(d.id)}" ${p.cash >= d.debt ? '' : 'disabled'}>Погасить</button>` : ''}</div>`,
          )
          .join('')
      : '<div class="empty">Долгов нет</div>';
    const prog = g.progress(p);
    return `<h3>${tokenSvg(p.token, p.color)} ${esc(p.name)}</h3>
      <div class="fs-profline">${pr.emoji} ${esc(pr.name)}${p.children ? ` · детей: ${p.children}/${MAX_CHILDREN}` : ''}</div>
      <div class="fs-sum">
        <div><span>На руках</span><b>${money(p.cash)}</b></div>
        <div><span>Денежный поток</span><b class="${g.cashflow(p) >= 0 ? 'pos' : 'neg'}">${money(g.cashflow(p))}/мес</b></div>
      </div>
      <div class="fs-freedom"><div class="fs-bar big"><i style="width:${prog}%"></i></div>
        <span>Пассивный доход ${money(g.passive(p))} из ${money(g.expenses(p))} расходов — свобода ${prog}%</span></div>
      <div class="fs-sec">Доходы <b>${money(g.income(p))}</b></div>${income}
      <div class="fs-sec">Расходы <b>${money(g.expenses(p))}</b></div>${exp}
      <div class="fs-sec">Активы</div>${assets}
      <div class="fs-sec">Долги</div>${debts}
      ${p.bankLoan ? `<div class="fs-asset"><b>Кредит банка</b><span>${money(p.bankLoan)} · платёж ${money(g.loanPayment(p))}/мес</span></div>` : ''}
      ${mine ? '<button class="btn blue" data-act="bank">🏦 Банк: взять или погасить кредит</button>' : ''}
      <div class="fs-tabs">${g.state.players.map((x) => `<button class="${x.id === pid ? 'sel' : ''}" data-act="finance" data-id="${x.id}" style="--pc:${x.color}">${tokenSvg(x.token, x.color)}</button>`).join('')}</div>
      <button class="btn ghost" data-act="close">Закрыть</button>`;
  }

  private bankHtml(): string {
    const g = this.game!;
    const p = g.player(g.state.current);
    if (p.isBot) return `<h3>🏦 Банк</h3><div class="msg">Сейчас ходит бот — банк работает с тем, чей ход.</div><button class="btn ghost" data-act="close">Закрыть</button>`;
    const repays = [10000, 100000, 1000000].filter((a) => a <= p.bankLoan);
    return `<h3>🏦 Банк · ${esc(p.name)}</h3>
      <div class="hint">Кредит выдаётся суммами по ${money(LOAN_STEP)}. Платёж — 10% от долга каждый месяц.</div>
      <div class="fs-sum"><div><span>На руках</span><b>${money(p.cash)}</b></div><div><span>Долг банку</span><b>${money(p.bankLoan)}</b></div></div>
      <div class="fs-sec">Взять</div>
      <div class="row">${[10000, 100000, 1000000].map((a) => `<button class="btn yellow" data-act="loan" data-amount="${a}">+${short(a)}</button>`).join('')}</div>
      ${
        p.bankLoan
          ? `<div class="fs-sec">Погасить</div><div class="row">${repays.map((a) => `<button class="btn green" data-act="repay" data-amount="${a}" ${p.cash >= a ? '' : 'disabled'}>−${short(a)}</button>`).join('')}
              <button class="btn green" data-act="repay" data-amount="${Math.min(p.bankLoan, Math.floor(p.cash / LOAN_STEP) * LOAN_STEP)}" ${p.cash >= LOAN_STEP ? '' : 'disabled'}>Сколько могу</button></div>`
          : ''
      }
      <button class="btn ghost" data-act="close">Закрыть</button>`;
  }

  private winHtml(): string {
    const g = this.game!;
    const s = g.state;
    const w = s.winner !== null ? g.player(s.winner) : null;
    if (!w) return `<h3>Игра окончена</h3><button class="btn green" data-act="menu">В меню</button>`;
    const pr = PROF_BY_ID[w.prof];
    return `<div class="win" style="--pc:${w.color}">
        <div class="win-cup">🏝️</div>
        <div class="win-token">${tokenSvg(w.token, w.color)}</div>
        <div class="win-title">${esc(w.name)} — свободен!</div>
        <div class="win-sub">${pr.emoji} ${esc(pr.name)} вырвался из гонки: пассивный доход больше расходов</div>
        <div class="win-stats">
          <div><b>${money(g.passive(w))}</b><span>пассивный доход</span></div>
          <div><b>${money(g.expenses(w))}</b><span>расходы</span></div>
          <div><b>${w.assets.length}</b><span>активов</span></div>
          <div><b>${Math.ceil(s.turn / s.players.length)}</b><span>кругов</span></div>
        </div>
        <div class="win-losers">${s.players
          .filter((p) => p.id !== w.id)
          .map((p) => `<span>${tokenSvg(p.token, p.color)} ${esc(p.name)} — свобода ${g.progress(p)}%</span>`)
          .join('')}</div>
      </div>
      <button class="btn green big" data-act="again">Сыграть ещё</button>
      <button class="btn ghost" data-act="menu">В меню</button>`;
  }

  // ——————————————— Ходы ———————————————

  private sfx(n: SoundName): void {
    this.sound.play(n);
  }

  private showToast(msg: string): void {
    this.toast = msg;
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toast = null;
      if (this.game) this.render();
    }, 2600);
    if (this.game) this.render();
  }

  private async act(pid: number, a: FsAction): Promise<void> {
    const g = this.game;
    if (!g || this.busy) return;
    try {
      g.dispatch(pid, a);
    } catch (e) {
      if (e instanceof FsError) {
        this.showToast(e.message);
        return;
      }
      throw e;
    }
    if (a.type === 'buy' || a.type === 'pass' || a.type === 'done') this.qty = 0;
    this.save();
    await this.play(g.drainEvents());
    this.save();
    this.render();
    if (g.state.phase === 'gameover') this.celebrate();
    this.scheduleBot();
  }

  private async play(events: FsEvent[]): Promise<void> {
    const gen = this.gen;
    const g = this.game!;
    this.busy = true;
    try {
      for (const e of events) {
        if (gen !== this.gen) return;
        switch (e.kind) {
          case 'dice':
            this.sfx('dice');
            break;
          case 'move': {
            let pos = this.shownPos[e.player];
            while (pos !== e.to) {
              pos = (pos + 1) % BOARD.length;
              this.shownPos[e.player] = pos;
              this.render();
              this.sfx('step');
              await sleep(STEP_MS);
            }
            this.sfx('land');
            break;
          }
          case 'money':
            if (e.why === 'Зарплата') this.sfx(e.delta >= 0 ? 'coin' : 'pay');
            break;
          case 'card':
            this.sfx('card');
            this.render();
            await sleep(300);
            break;
          case 'info':
            this.sfx(e.tone === 'good' ? 'coin' : e.tone === 'bad' ? 'pay' : 'click');
            await this.showNotice({ title: e.title, text: e.text, tone: e.tone, player: e.player });
            break;
          case 'escape':
            this.sfx('win');
            break;
        }
      }
    } finally {
      if (gen === this.gen) {
        this.busy = false;
        this.shownPos = g.state.players.map((p) => p.position);
      }
    }
  }

  /** Сообщение в центре поля: ждёт «OK» (для хода ботов — закрывается само). */
  private showNotice(n: Notice): Promise<void> {
    this.notice = n;
    this.render();
    return new Promise((resolve) => {
      const done = () => {
        if (this.noticeDone !== done) return;
        this.noticeDone = null;
        this.notice = null;
        resolve();
      };
      this.noticeDone = done;
      if (this.game!.player(this.game!.state.current).isBot) setTimeout(done, 1800);
    });
  }

  private celebrate(): void {
    this.modal = 'win';
    this.render();
    const r = this.root.querySelector('.win-cup')?.getBoundingClientRect();
    if (r) confetti(r, ['#ffbe0b', '#2bb673', '#3a86ff', '#ff4d6d', '#9b5de5'], 60, 1.4);
  }

  private scheduleBot(): void {
    if (this.botTimer !== null) clearTimeout(this.botTimer);
    this.botTimer = null;
    const g = this.game;
    if (!g || g.state.phase === 'gameover') return;
    this.botTimer = window.setTimeout(() => {
      this.botTimer = null;
      if (this.game !== g || this.busy || this.notice || this.modal === 'profs') return this.scheduleBot();
      // Боты отвечают на карточку рынка/акций, кто бы ни ходил.
      for (const pl of g.state.players) {
        if (!pl.isBot) continue;
        const sell = fsBotSell(g, pl.id);
        if (sell) return void this.act(pl.id, sell);
      }
      const cur = g.player(g.state.current);
      if (!cur.isBot) return;
      const a = fsBotDecide(g, cur.id);
      if (a) void this.act(cur.id, a);
    }, BOT_DELAY);
  }

  // ——————————————— Клики ———————————————

  private onClick(e: MouseEvent): void {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    this.sound.unlock();
    if (!t) {
      const el = e.target as HTMLElement;
      if (el.classList.contains('overlay') && !el.querySelector('.handoff') && this.modal !== 'profs' && this.modal !== 'win') {
        this.modal = null;
        if (this.game) this.render();
        else this.renderMenu();
      }
      return;
    }
    const act = t.dataset.act!;
    const id = Number(t.dataset.id);
    const g = this.game;
    if (act !== 'roll') this.sfx('click');
    switch (act) {
      case 'hub':
        this.save();
        return this.onHub();
      case 'nextToken': {
        const used = new Set(this.setup.map((r) => r.token));
        const all = PLAYER_TOKENS;
        let k = all.indexOf(this.setup[id].token);
        for (let n = 0; n < all.length; n++) {
          k = (k + 1) % all.length;
          if (!used.has(all[k])) break;
        }
        this.setup[id].token = all[k];
        lsSet(SETUP_KEY, this.setup);
        return this.renderMenu();
      }
      case 'toggleKind':
        this.setup[id].isBot = !this.setup[id].isBot;
        if (this.setup[id].isBot && !this.setup[id].name.startsWith('Бот')) this.setup[id].name = `Бот ${['Олег', 'Ника', 'Тимур', 'Соня', 'Артём', 'Вика'][id % 6]}`;
        lsSet(SETUP_KEY, this.setup);
        return this.renderMenu();
      case 'removePlayer':
        if (this.setup.length > 1) this.setup.splice(id, 1);
        lsSet(SETUP_KEY, this.setup);
        return this.renderMenu();
      case 'addPlayer':
        if (this.setup.length < 6) this.setup.push({ name: `Бот ${['Олег', 'Ника', 'Тимур', 'Соня', 'Артём', 'Вика'][this.setup.length % 6]}`, isBot: true, token: '' });
        this.fixTokens();
        lsSet(SETUP_KEY, this.setup);
        return this.renderMenu();
      case 'new':
        return this.newGame();
      case 'again': {
        if (g) this.setup = g.state.players.map((p) => ({ name: p.name, isBot: p.isBot, token: p.token }));
        this.modal = null;
        return this.newGame();
      }
      case 'continue':
        if (!this.open(t.dataset.id!)) this.showToast('Не удалось открыть партию');
        return;
      case 'hide':
        this.modal = `hide:${t.dataset.id}`;
        return this.renderMenu();
      case 'hideYes': {
        const gid = t.dataset.id!;
        lsDel(gameKey(gid));
        lsSet(INDEX_KEY, this.index().filter((m) => m.id !== gid));
        if (ls<string | null>(LAST_KEY, null) === gid) lsDel(LAST_KEY);
        this.modal = null;
        return this.renderMenu();
      }
      case 'rules':
        this.modal = 'rules';
        return this.renderMenu();
      case 'rulesIn':
        this.modal = 'rules';
        return this.render();
      case 'close':
        this.modal = null;
        if (g) {
          this.render();
          this.scheduleBot();
        } else this.renderMenu();
        return;
      case 'menu':
        this.save();
        lsDel(LAST_KEY);
        this.gen++;
        this.modal = null;
        this.game = null;
        return this.renderMenu();
      case 'sound':
        this.sound.enabled = !this.sound.enabled;
        return this.render();
      case 'settings':
        this.modal = 'settings';
        return this.render();
      case 'finance':
        this.modal = `fin:${Number.isFinite(id) ? id : this.me()}`;
        return this.render();
      case 'bank':
        this.modal = 'bank';
        return this.render();
      case 'log':
        this.modal = 'log';
        return this.render();
      case 'showWin':
        this.modal = 'win';
        return this.render();
      case 'ready':
        this.holder = g!.state.current;
        return this.render();
      case 'noticeOk':
        this.noticeDone?.();
        return;
    }
    if (!g) return;
    const cur = g.state.current;
    switch (act) {
      case 'roll':
        return void this.act(cur, { type: 'roll' });
      case 'chooseSmall':
        return void this.act(cur, { type: 'chooseDeal', size: 'small' });
      case 'chooseBig':
        return void this.act(cur, { type: 'chooseDeal', size: 'big' });
      case 'buy':
        return void this.act(cur, { type: 'buy' });
      case 'buyStock':
        return void this.act(cur, { type: 'buy', qty: this.qty });
      case 'qty': {
        const d = g.state.card?.card as DealCard | undefined;
        if (!d || d.kind !== 'stock') return;
        this.qty = Math.max(0, Math.min(Math.floor(g.player(cur).cash / d.price), this.qty + Number(t.dataset.d)));
        return this.render();
      }
      case 'qtyMax': {
        const d = g.state.card?.card as DealCard | undefined;
        if (!d || d.kind !== 'stock') return;
        this.qty = Math.floor(g.player(cur).cash / d.price);
        return this.render();
      }
      case 'pass':
        return void this.act(cur, { type: 'pass' });
      case 'done':
        return void this.act(cur, { type: 'done' });
      case 'sell':
        return void this.act(id, { type: 'sell', uid: t.dataset.uid! });
      case 'donate':
        return void this.act(cur, { type: 'donate' });
      case 'skipCharity':
        return void this.act(cur, { type: 'skipCharity' });
      case 'endTurn':
        this.holder = this.humans().length > 1 ? null : this.holder;
        return void this.act(cur, { type: 'endTurn' });
      case 'loanFor':
      case 'loan':
        return void this.act(cur, { type: 'takeLoan', amount: Number(t.dataset.amount) });
      case 'repay':
        return void this.act(cur, { type: 'repayLoan', amount: Number(t.dataset.amount) });
      case 'payDebt':
        return void this.act(cur, { type: 'payDebt', id: t.dataset.debt! });
    }
  }
}
