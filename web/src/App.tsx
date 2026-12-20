import { IonButton, IonContent } from '@ionic/react';
import type { Session } from '@supabase/supabase-js';
import { useEffect, useState } from 'react';
import { AuthScreen } from './AuthScreen';
import { supabase } from './supabase';
import { Trips } from './Trips';
import { SharedTripPage } from './Sharing';

export function App() {
  const [session, setSession] = useState<Session | null>();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState('');
  const path = window.location.pathname.replace(/\/$/, '') || '/';
  const resetting = path === '/reset-password';
  const tripId = path.match(/^\/trips\/([^/]+)$/)?.[1] ?? null;
  const shareToken = path.match(/^\/share\/([^/]+)$/)?.[1] ?? null;
  const inWorkspace = (Boolean(session) && !resetting) || Boolean(shareToken);

  useEffect(() => {
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((_event, currentSession) => {
      setSession(currentSession);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  async function signOut() {
    if (!supabase || signingOut) return;
    setSigningOut(true);
    setSignOutError('');
    try {
      const { error } = await supabase.auth.signOut({ scope: 'local' });
      if (error) throw error;
      if (path !== '/') window.location.replace('/');
    } catch {
      setSignOutError('Could not sign out. Try again.');
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <IonContent className="app-content">
      <header className="app-header">
        <div className="header-inner">
          <a className="brand" href="/" aria-label="Sutrula home"><img className="brand-logo" src="/sutrula-logo.png" alt="" /><span>sutrula<span className="period">.</span></span></a>
          {session && inWorkspace && (
            <IonButton fill="clear" className="signout" disabled={signingOut} onClick={signOut}>Sign out</IonButton>
          )}
        </div>
      </header>
      <main className={inWorkspace ? 'workspace' : 'account-page'}>
        {signOutError && <p className="message error" role="alert">{signOutError}</p>}
        {!supabase ? (
          <section className="surface auth-card">
            <h1>Connect local Supabase</h1>
            <p className="intro">Set the Supabase URL and publishable key in the web environment, then restart the app.</p>
          </section>
        ) : shareToken ? (
          <SharedTripPage token={shareToken} />
        ) : session === undefined ? (
          <p className="intro" role="status">Opening Sutrula…</p>
        ) : inWorkspace && session ? (
          <Trips key={session.user.id} tripId={tripId} userId={session.user.id} />
        ) : (
          <AuthScreen session={session} resetting={resetting} />
        )}
      </main>
    </IonContent>
  );
}
