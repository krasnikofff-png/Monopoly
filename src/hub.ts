// «Игротека»: главный экран с выбором игры.
import { tokenSvg } from './ui/tokens';

export type AppId = 'monopoly' | 'freedom';
const APP_KEY = 'gz-app';

export function savedApp(): AppId | 'hub' | null {
  try {
    const v = localStorage.getItem(APP_KEY);
    return v === 'monopoly' || v === 'freedom' || v === 'hub' ? v : null;
  } catch {
    return null;
  }
}

export function rememberApp(app: AppId | 'hub'): void {
  try {
    localStorage.setItem(APP_KEY, app);
  } catch {
    /* без памяти — просто откроется выбор игры */
  }
}

export function renderHub(root: HTMLElement, launch: (app: AppId) => void): void {
  root.innerHTML = `
    <div class="menu hub">
      <div class="logo"><span>ИГРОТЕКА</span><b>НАСТОЛКИ</b></div>
      <div class="hub-lead">Во что играем?</div>
      <button class="hub-card mm" data-app="monopoly">
        <span class="hub-ill">${tokenSvg('car', '#ff4d6d')}${tokenSvg('duck', '#3a86ff')}</span>
        <span class="hub-txt"><b>Москва Магнат</b><small>Покупайте улицы Москвы, стройте дома и разоряйте соперников арендой.</small></span>
      </button>
      <button class="hub-card fs" data-app="freedom">
        <span class="hub-ill"><i>💰</i><i>📈</i></span>
        <span class="hub-txt"><b>Финансовая свобода</b><small>Выберитесь из гонки «зарплата — расходы»: акции, квартиры, бизнес и пассивный доход.</small></span>
      </button>
    </div>`;
  root.querySelectorAll<HTMLElement>('[data-app]').forEach((b) =>
    b.addEventListener('click', () => launch(b.dataset.app as AppId)),
  );
}
