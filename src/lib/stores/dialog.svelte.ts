export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
}

export interface PendingConfirm {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  danger: boolean;
  resolve: (answer: boolean) => void;
}

/** Внутрішні діалоги підтвердження замість window.confirm. */
class DialogStore {
  current = $state.raw<PendingConfirm | null>(null);

  confirm(options: ConfirmOptions): Promise<boolean> {
    // Якщо вже відкрито інший діалог, він скасовується, щоб не лишати «висячих» обіцянок.
    this.current?.resolve(false);
    return new Promise<boolean>((resolve) => {
      this.current = {
        title: options.title,
        message: options.message,
        confirmLabel: options.confirmLabel,
        cancelLabel: options.cancelLabel ?? 'Скасувати',
        danger: options.danger ?? false,
        resolve,
      };
    });
  }

  answer(value: boolean): void {
    const pending = this.current;
    this.current = null;
    pending?.resolve(value);
  }
}

export const dialog = new DialogStore();
