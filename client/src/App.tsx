import { useEffect, useRef } from 'react';
import { Navigate, NavLink, Outlet, Route, Routes } from 'react-router';
import { useAuth } from './auth.tsx';
import { api, getDevicePosition } from './api.ts';
import { AuthPage } from './pages/AuthPage.tsx';
import { OnboardingPage } from './pages/OnboardingPage.tsx';
import { DiscoverPage } from './pages/DiscoverPage.tsx';
import { ActivitiesPage } from './pages/ActivitiesPage.tsx';
import { ActivityDetailPage } from './pages/ActivityDetailPage.tsx';
import { EventPage } from './pages/EventPage.tsx';
import { PhotoCreditsPage, PrivacyPage, TermsPage } from './pages/LegalPages.tsx';
import { VerifyEmailPage, VerifyGate } from './pages/VerifyPages.tsx';
import { ForgotPasswordPage, ResetPasswordPage } from './pages/PasswordPages.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { SocialPage } from './pages/SocialPage.tsx';
import { SiteHeader } from './components/Logo.tsx';
import { CompassIcon, ListIcon, UserIcon, UsersIcon } from './components/icons.tsx';

export function App() {
  const { me, loading } = useAuth();

  if (loading) return <div className="splash" aria-busy="true" />;

  return (
    <>
    <SiteHeader />
    <Routes>
      {!me ? (
        <>
          <Route path="/login" element={<AuthPage mode="login" />} />
          <Route path="/signup" element={<AuthPage mode="signup" />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/photo-credits" element={<PhotoCreditsPage />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </>
      ) : !me.user.emailVerified ? (
        <>
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/photo-credits" element={<PhotoCreditsPage />} />
          <Route path="*" element={<VerifyGate />} />
        </>
      ) : !me.profile.onboardingCompleted ? (
        <>
          <Route path="/onboarding" element={<OnboardingPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/photo-credits" element={<PhotoCreditsPage />} />
          <Route path="*" element={<Navigate to="/onboarding" replace />} />
        </>
      ) : (
        <>
          <Route element={<TabShell />}>
            <Route path="/discover" element={<DiscoverPage />} />
            <Route path="/activities" element={<ActivitiesPage />} />
            <Route path="/activities/:id" element={<ActivityDetailPage />} />
            <Route path="/social" element={<SocialPage />} />
            <Route path="/events/:id" element={<EventPage />} />
            <Route path="/profile" element={<SettingsPage />} />
          </Route>
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/photo-credits" element={<PhotoCreditsPage />} />
          <Route path="*" element={<Navigate to="/discover" replace />} />
        </>
      )}
    </Routes>
    </>
  );
}

function TabShell() {
  useLiveDeviceLocation();
  return (
    <div className="shell">
      <main className="shell-main">
        <Outlet />
      </main>
      <nav className="tabbar" aria-label="Main">
        <NavLink to="/discover" className="tab">
          <CompassIcon />
          <span>Discover</span>
        </NavLink>
        <NavLink to="/activities" className="tab">
          <ListIcon />
          <span>Activities</span>
        </NavLink>
        <NavLink to="/social" className="tab">
          <UsersIcon />
          <span>Social</span>
        </NavLink>
        <NavLink to="/profile" className="tab">
          <UserIcon />
          <span>Profile</span>
        </NavLink>
      </nav>
    </div>
  );
}

/**
 * In device mode, refresh the stored coordinates once per app launch so distance
 * math follows the user around. Failures are silent: the last known position stays.
 */
function useLiveDeviceLocation() {
  const { me, setMe } = useAuth();
  const done = useRef(false);
  const mode = me?.profile.location?.mode;
  useEffect(() => {
    if (mode !== 'device' || done.current) return;
    done.current = true;
    getDevicePosition()
      .then((pos) => api.setLocation({ mode: 'device', ...pos }))
      .then(setMe)
      .catch(() => {});
  }, [mode, setMe]);
}
