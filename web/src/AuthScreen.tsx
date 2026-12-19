import { IonButton } from '@ionic/react';
import type { Session } from '@supabase/supabase-js';
import { useState, type FormEvent } from 'react';
import { signInWithGoogle, supabase } from './supabase';
import googleSignInButton from './assets/google-signin.png';

type AuthMode = 'sign-in' | 'sign-up' | 'forgot-password';

const authCopy = {
  'sign-in': { title: 'Welcome back', action: 'Sign in' },
  'sign-up': { title: 'Create your account', action: 'Create account' },
  'forgot-password': { title: 'Reset your password', action: 'Send reset link' },
};

export function AuthScreen({ session, resetting }: { session: Session | null; resetting: boolean }) {
  const [mode, setMode] = useState<AuthMode>(resetting ? 'forgot-password' : 'sign-in');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(() => {
    const query = new URLSearchParams(window.location.search);
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    return query.has('error') || fragment.has('error')
      ? 'Sign-in could not be completed. Please try again.'
      : '';
  });
  const [notice, setNotice] = useState('');
  const [passwordUpdated, setPasswordUpdated] = useState(false);
  const changePassword = resetting && Boolean(session);
  const showGoogle = !resetting && mode !== 'forgot-password';
  const copy = changePassword ? { title: 'Choose a new password', action: 'Save new password' } : authCopy[mode];

  function switchMode(next: AuthMode) {
    setMode(next);
    setError('');
    setNotice('');
  }

  async function continueWithGoogle() {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await signInWithGoogle();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Google sign-in could not be started.');
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || busy) return;
    const fields = new FormData(event.currentTarget);
    const email = String(fields.get('email') ?? '').trim();
    const password = String(fields.get('password') ?? '');
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (changePassword) {
        const result = await supabase.auth.updateUser({ password });
        if (result.error) throw result.error;
        setPasswordUpdated(true);
      } else if (mode === 'forgot-password') {
        const result = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: new URL('/reset-password', window.location.origin).href,
        });
        if (result.error) throw result.error;
        setNotice('If an account uses that address, a reset link will arrive shortly.');
      } else if (mode === 'sign-up') {
        const result = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: window.location.origin },
        });
        if (result.error) throw result.error;
        if (!result.data.session) setNotice('Check your email for the link to confirm your account.');
      } else {
        const result = await supabase.auth.signInWithPassword({ email, password });
        if (result.error) throw result.error;
      }
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Try again in a moment.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="surface auth-card" aria-labelledby="auth-title">
      <h1 id="auth-title">{passwordUpdated ? 'Password updated' : copy.title}</h1>
      {passwordUpdated ? (
        <IonButton href="/" className="action" expand="block">Open my trips</IonButton>
      ) : (
        <>
          {resetting && !session && (
            <p className="intro" role="status">This reset link is unavailable. Request a fresh link to continue.</p>
          )}
          {showGoogle && (
            <div className="social-signin">
              <button
                type="button"
                className="google-signin"
                disabled={busy}
                onClick={continueWithGoogle}
              >
                <img src={googleSignInButton} alt="Sign in with Google" />
              </button>
              <p className="signin-divider"><span>or use email</span></p>
            </div>
          )}
          <form className="fields" key={changePassword ? 'new-password' : mode} onSubmit={submit}>
            {!changePassword && (
              <label>
                Email
                <input type="email" name="email" autoComplete="email" required />
              </label>
            )}
            {(changePassword || mode !== 'forgot-password') && (
              <label>
                {changePassword ? 'New password' : 'Password'}
                <input
                  type="password"
                  name="password"
                  autoComplete={changePassword || mode === 'sign-up' ? 'new-password' : 'current-password'}
                  minLength={changePassword || mode === 'sign-up' ? 8 : undefined}
                  required
                />
              </label>
            )}
            {(changePassword || mode === 'sign-up') && <small>Use at least eight characters.</small>}
            {error && <p className="message error" role="alert">{error}</p>}
            {notice && <p className="message" role="status">{notice}</p>}
            <IonButton type="submit" className="action" expand="block" disabled={busy}>
              {busy ? 'Please wait…' : copy.action}
            </IonButton>
          </form>
          {!changePassword && (
            <div className="auth-actions">
              {mode === 'sign-in' ? (
                <>
                  <button type="button" onClick={() => switchMode('sign-up')}>Create an account</button>
                  <button type="button" onClick={() => switchMode('forgot-password')}>Forgot password?</button>
                </>
              ) : resetting ? (
                <a href="/">Back to sign in</a>
              ) : (
                <button type="button" onClick={() => switchMode('sign-in')}>Back to sign in</button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
