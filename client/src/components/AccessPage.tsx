/** Setup → Access: the password for everything except the Performer page. */
import React, { useEffect, useId, useState } from 'react';
import { adminPost, checkAuth, setToken, type AuthStatus } from '../auth.js';
import { useShowStore } from '../store/useShowStore.js';
import { confirmAction } from './ConfirmDialog.js';
import css from './access.module.css';
import looks from './looks.module.css';
import overlay from './overlay.module.css';

const MIN = 6; // same as the server's MIN_PASSWORD

export default function AccessPage() {
  const addToast = useShowStore((s) => s.addToast);
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const errorId = useId();

  const refresh = () => checkAuth().then((s) => { setStatus(s); setUnreachable(false); }, () => setUnreachable(true));
  useEffect(() => { void refresh(); }, []);

  const save = async (password: string | null) => {
    setBusy(true);
    setError('');
    try {
      const res = await adminPost('/api/auth/password', { current, password });
      const body = await res.json() as { token?: string; error?: string };
      if (!res.ok) {
        setError(res.status === 401 ? "The current password isn't right." : body.error ?? "The password couldn't be saved.");
        return;
      }
      setToken(body.token ?? '');
      useShowStore.setState({ signedOut: false }); // if the old one was refused before this answer came
      setCurrent('');
      setNext('');
      setShow(false);
      addToast('success', password === null ? 'Password removed' : 'Password saved');
      await refresh();
    } catch {
      setError("Can't reach lites. Check that it's running.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (await confirmAction({
      title: 'Remove the password?',
      body: 'Anyone on your network will be able to open lites and change the show.',
      action: 'Remove password',
      danger: true,
    })) await save(null);
  };

  const signOut = async () => {
    await adminPost('/api/auth/logout').catch(() => {});
    setToken('');
    window.location.reload();
  };

  if (!status) return <div className={css.page}>{unreachable && <p>Can't reach lites. Check that it's running.</p>}</div>;
  const on = status.authEnabled;

  return (
    <div className={css.page}>
      <div className={css.column}>
        <h2>{on ? 'A password is on' : 'No password'}</h2>
        <p>
          {on
            ? 'Each device asks for it once, then stays signed in for 30 days.'
            : 'Anyone on your network can open lites, change the show, and shut it down.'}
        </p>

        {status.fromEnvironment ? (
          <p>It's set in the <code>.env</code> file on the lites computer. To change it, edit <code>ADMIN_PASSWORD</code> there and restart lites.</p>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); void save(next); }}>
            {on && (
              <label className={looks.field}>
                Current password
                <input
                  className={looks.input} type={show ? 'text' : 'password'} autoComplete="current-password"
                  value={current} onChange={(e) => setCurrent(e.target.value)} aria-describedby={error ? errorId : undefined}
                />
              </label>
            )}
            <label className={looks.field}>
              New password
              <input
                className={looks.input} type={show ? 'text' : 'password'} autoComplete="new-password" minLength={MIN}
                placeholder={`At least ${MIN} characters`}
                value={next} onChange={(e) => setNext(e.target.value)} aria-describedby={error ? errorId : undefined}
              />
            </label>
            <label className={css.show}>
              <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
              Show what I type
            </label>
            {error && <p id={errorId} role="alert" className={css.error}>{error}</p>}
            <div className={css.buttons}>
              <button className={`${overlay.btn} ${overlay.confirm}`} disabled={busy || next.length < MIN || (on && !current)}>
                {on ? 'Change password' : 'Set password'}
              </button>
              {on && <button type="button" className={`${overlay.btn} ${overlay.danger}`} disabled={busy || !current} onClick={() => void remove()}>Remove password</button>}
            </div>
          </form>
        )}

        <ul className={css.notes}>
          <li>The Performer page never asks for a password. It runs the lights but can't change the show.</li>
          <li>Companion needs the password too. Enter it in the settings of its lites connection.</li>
          {!status.fromEnvironment && <li>Changing the password signs out every other device.</li>}
          {!status.fromEnvironment && <li>Forgot it? On the lites computer, delete <code>access.json</code> from the folder that holds your show, then restart lites.</li>}
        </ul>

        {on && <button className={overlay.btn} onClick={() => void signOut()}>Sign out on this device</button>}
      </div>
    </div>
  );
}
