export type ToastKind = 'ok' | 'error' | 'info';

export interface Toast {
  id: number;
  kind: ToastKind;
  text: string;
}

class ToastStore {
  items = $state.raw<Toast[]>([]);
  #seq = 0;

  push(kind: ToastKind, text: string): void {
    const id = ++this.#seq;
    this.items = [...this.items, { id, kind, text }];
    const lifetime = kind === 'error' ? 10_000 : 5_000;
    setTimeout(() => this.dismiss(id), lifetime);
  }

  ok(text: string): void {
    this.push('ok', text);
  }

  info(text: string): void {
    this.push('info', text);
  }

  error(text: string): void {
    this.push('error', text);
  }

  dismiss(id: number): void {
    this.items = this.items.filter((toast) => toast.id !== id);
  }
}

export const toast = new ToastStore();
