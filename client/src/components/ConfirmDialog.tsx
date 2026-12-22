/** In-app replacement for window.confirm(): `if (await confirmAction({...}))`. */
import React from 'react';
import { create } from 'zustand';
import * as AlertDialog from '@radix-ui/react-alert-dialog';
import css from './overlay.module.css';

interface Ask {
  title: string;
  body?: string;
  /** Label of the button that goes ahead, e.g. "Delete" */
  action: string;
  danger?: boolean;
}

const useAsk = create<{ ask: Ask | null; answer: (ok: boolean) => void }>(() => ({ ask: null, answer: () => {} }));

export function confirmAction(ask: Ask): Promise<boolean> {
  useAsk.getState().answer(false); // a second question cancels the first
  return new Promise((resolve) => {
    useAsk.setState({ ask, answer: (ok) => { useAsk.setState({ ask: null, answer: () => {} }); resolve(ok); } });
  });
}

/** Mounted once in App. */
export default function ConfirmHost() {
  const { ask, answer } = useAsk();
  return (
    <AlertDialog.Root open={!!ask} onOpenChange={(open) => { if (!open) answer(false); }}>
      {ask && (
        <AlertDialog.Portal>
          <AlertDialog.Overlay className={css.scrim} />
          <AlertDialog.Content className={css.dialog} {...(ask.body ? {} : { 'aria-describedby': undefined })}>
            <AlertDialog.Title className={css.title}>{ask.title}</AlertDialog.Title>
            {ask.body && <AlertDialog.Description className={css.body}>{ask.body}</AlertDialog.Description>}
            <div className={css.actions}>
              <AlertDialog.Cancel className={css.btn}>Cancel</AlertDialog.Cancel>
              <button className={`${css.btn} ${ask.danger ? css.confirmDanger : css.confirm}`} onClick={() => answer(true)}>
                {ask.action}
              </button>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      )}
    </AlertDialog.Root>
  );
}
