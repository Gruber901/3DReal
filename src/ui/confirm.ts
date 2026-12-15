import type { Dweller } from './dwell';

/**
 * In-app yes/no dialog that hands can answer (pinch or point-and-hold on a button), unlike
 * `window.confirm`. Only its buttons take fingertip dwell while it is open.
 */
export class ConfirmDialog {
  private el: HTMLDivElement;
  private msg: HTMLDivElement;
  private ok: HTMLButtonElement;
  private resolve: ((yes: boolean) => void) | null = null;

  constructor(
    root: HTMLElement,
    private dweller: Dweller,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'confirm';
    this.el.innerHTML = `<div class="confirm-box" data-dwell-modal><div class="confirm-msg"></div><div class="confirm-btns"></div></div>`;
    this.msg = this.el.querySelector('.confirm-msg')!;
    const btns = this.el.querySelector('.confirm-btns')!;
    const btn = (label: string, cls: string, yes: boolean) => {
      const b = document.createElement('button');
      b.className = `bar-btn ${cls}`;
      b.dataset.handClick = '';
      b.dataset.dwell = '';
      b.innerHTML = `<span class="fill"></span><span class="lbl">${label}</span>`;
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this.close(yes);
      });
      btns.appendChild(b);
      return b;
    };
    btn('Cancel', 'cancel', false);
    this.ok = btn('OK', 'ok', true);
    // Clicking the dimmed backdrop cancels.
    this.el.addEventListener('click', (e) => {
      if (e.target === this.el) this.close(false);
    });
    window.addEventListener('keydown', (e) => {
      if (!this.resolve) return;
      if (e.key === 'Escape') this.close(false);
      else if (e.key === 'Enter') this.close(true);
    });
    root.appendChild(this.el);
  }

  get open(): boolean {
    return this.resolve !== null;
  }

  ask(message: string, okLabel: string): Promise<boolean> {
    this.close(false);
    this.msg.textContent = message;
    this.ok.querySelector('.lbl')!.textContent = okLabel;
    this.el.classList.add('show');
    this.dweller.disarm();
    return new Promise((res) => (this.resolve = res));
  }

  private close(yes: boolean): void {
    const r = this.resolve;
    if (!r) return;
    this.resolve = null;
    this.el.classList.remove('show');
    this.dweller.disarm();
    r(yes);
  }
}
