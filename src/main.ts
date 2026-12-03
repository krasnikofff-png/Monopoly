import './ui/fonts.css';
import './ui/styles.css';
import './freedom/freedom.css';
import { App } from './ui/app';
import { FsApp } from './freedom/ui';
import { type AppId, rememberApp, renderHub, savedApp } from './hub';
import type { GameState } from './engine/types';

// При обновлении опубликованной страницы claude.ai передаёт новой версии снимок
// текущей партии — так игра продолжается без перезапуска.
type Snapshot = { state?: GameState; gameId?: string; rev?: number; undo?: { state: GameState; player: number } };
type Hot = {
  data?: Snapshot;
  ready?: (start: (data: Snapshot) => void) => void;
  snapshot?: (fn: () => unknown) => void;
};
const hot = (window as unknown as { claude?: { hot?: Hot } }).claude?.hot;

// Если что-то пошло не так — не «зависаем» молча, а предлагаем перезапуск.
// Партия сохраняется после каждого действия, и после перезапуска игра откроет её сама.
let crashShown = false;
function showCrash(err: unknown): void {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  try {
    localStorage.setItem('mm-last-error', `${new Date().toISOString()} ${msg}`.slice(0, 500));
  } catch {
    /* ignore */
  }
  if (crashShown) return;
  crashShown = true;
  const box = document.createElement('div');
  box.className = 'crash';
  box.innerHTML = `<div class="crash-card"><b>Что-то пошло не так</b>
    <span>Партия сохранена. Нажмите «Перезапустить» — игра откроется с того же места.</span>
    <small></small>
    <button>Перезапустить</button></div>`;
  box.querySelector('small')!.textContent = msg.slice(0, 160);
  box.querySelector('button')!.addEventListener('click', () => location.reload());
  document.body.appendChild(box);
}
window.addEventListener('error', (e) => {
  // Служебные сообщения браузера и чужих скриптов — не поломка игры.
  if (!e.error || /ResizeObserver|Script error/i.test(e.message ?? '')) return;
  showCrash(e.error);
});

/** Вернуться к выбору игры: перезагрузка, чтобы игры не мешали друг другу (таймеры, клавиши). */
function toHub(): void {
  rememberApp('hub');
  location.reload();
}

/** Каждая игра — в своём свежем контейнере. */
function mount(): HTMLElement {
  const host = document.getElementById('app')!;
  host.innerHTML = '';
  const el = document.createElement('div');
  el.className = 'app-root';
  host.appendChild(el);
  return el;
}

function launch(app: AppId, data: Snapshot = {}): void {
  rememberApp(app);
  if (app === 'freedom') {
    new FsApp(mount(), toHub);
    return;
  }
  const game = new App(mount(), data ?? null, toHub);
  try {
    hot?.snapshot?.(() => game.snapshot());
  } catch {
    /* механизм обновления недоступен */
  }
}

function start(data: Snapshot = {}): void {
  // Партия Монополии из снимка (обновление страницы на claude.ai) — сразу в неё.
  if (data?.state) return launch('monopoly', data);
  const app = savedApp();
  if (app === 'monopoly' || app === 'freedom') return launch(app, data);
  // Первый запуск после появления «Игротеки»: незаконченная Монополия открывается сразу, как раньше.
  if (app === null) {
    try {
      if (localStorage.getItem('mm-last-open')) return launch('monopoly', data);
    } catch {
      /* ignore */
    }
  }
  renderHub(mount(), (a) => launch(a));
}

if (hot?.ready) hot.ready(start);
else start(hot?.data ?? {});

// Просим браузер не удалять сохранения при нехватке места.
void navigator.storage?.persist?.().catch(() => false);

// Игра без интернета: на своём сайте (не внутри claude.ai) ставим сервис-воркер.
if (import.meta.env.PROD && 'serviceWorker' in navigator && document.querySelector('link[rel="manifest"]') && location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      /* без офлайна — игра всё равно работает */
    });
  });
}
