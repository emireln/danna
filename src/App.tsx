import { useEffect, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AppShell } from './components/Shell';
import { TitleBar } from './components/TitleBar';
import { Notice } from './components/ui';
import { bridge } from './lib/bridge';
import { LIVE_TALK_ENABLED } from './lib/features';
import { hasWelcomed } from './lib/session';
import { AuthProvider, useAuth } from './state/auth';
import { AIProvider } from './state/ai';
import { AppDataProvider, useAppData } from './state/appData';
import { LookSync } from './state/look';
import { TabLayoutProvider, useTabLayout } from './state/tabLayout';
import { ToastProvider } from './state/toast';
import { UpdateNotice } from './components/UpdateNotice';
import { LanguageProvider, useT } from './lib/i18n/react';
import { Splash } from './screens/Splash';
import { WelcomeScreen } from './screens/WelcomeScreen';
import { AuthScreen } from './screens/AuthScreen';
import { SetupScreen } from './screens/SetupScreen';
import { TodayScreen } from './screens/TodayScreen';
import { RoadmapScreen } from './screens/RoadmapScreen';
import { StudyScreen, StudySectionScreen } from './screens/StudyScreen';
import { ReviewScreen } from './screens/ReviewScreen';
import { ExamScreen } from './screens/ExamScreen';
import { CoachScreen } from './screens/CoachScreen';
import { LiveScreen } from './screens/LiveScreen';
import { RunnerScreen } from './screens/RunnerScreen';
import { ReportScreen } from './screens/ReportScreen';
import { FriendsScreen } from './screens/FriendsScreen';
import { ProfileScreen } from './screens/ProfileScreen';
import { ProfileReportScreen } from './screens/ProfileReportScreen';
import { LibraryScreen } from './screens/LibraryScreen';
import { DecksScreen } from './screens/DecksScreen';
import { DeckScreen } from './screens/DeckScreen';
import { StudyDeckScreen } from './screens/StudyDeckScreen';
import { WriteScreen } from './screens/WriteScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { WhatsNewScreen } from './screens/WhatsNewScreen';

function RequireSignedIn({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <Splash />;
  if (status === 'out') {
    return <Navigate to={hasWelcomed() ? '/auth' : '/welcome'} replace state={{ from: location.pathname }} />;
  }
  return <>{children}</>;
}

function RequireSetup({ children }: { children: ReactNode }) {
  const { ready, profile } = useAppData();
  if (!ready) return <Splash />;
  if (!profile) return <ProfileProblem />;
  if (!profile.onboarding_done) return <Navigate to="/setup" replace />;
  return <>{children}</>;
}

function ProfileProblem() {
  const navigate = useNavigate();
  const { signOut, mode } = useAuth();
  const { refresh, loadError } = useAppData();
  const t = useT();
  return (
    <div className="auth">
      <div className="auth__card">
        <Notice tone="error">{loadError ? t(loadError) : t('We could not load your profile.')}</Notice>
        <button className="btn btn--primary btn--block" onClick={() => void refresh()}>
          {t('Try again')}
        </button>
        <button
          className="btn btn--ghost btn--block"
          onClick={async () => {
            await signOut();
            navigate('/auth', { replace: true });
          }}
        >
          {mode === 'supabase' ? t('Back to sign in') : t('Back')}
        </button>
      </div>
    </div>
  );
}

// The tray menu can open a page; the interface follows.
function NavigationBridge() {
  const navigate = useNavigate();
  useEffect(() => (bridge ? bridge.onNavigate((path) => navigate(path)) : undefined), [navigate]);
  return null;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/welcome" element={<WelcomeScreen />} />
      <Route path="/auth" element={<AuthScreen />} />
      <Route
        path="/setup"
        element={
          <RequireSignedIn>
            <SetupScreen />
          </RequireSignedIn>
        }
      />
      <Route
        path="/play/diagnostic"
        element={
          <RequireSignedIn>
            <RequireSetup>
              <RunnerScreen />
            </RequireSetup>
          </RequireSignedIn>
        }
      />
      <Route
        path="/play/review"
        element={
          <RequireSignedIn>
            <RequireSetup>
              <RunnerScreen />
            </RequireSetup>
          </RequireSignedIn>
        }
      />
      <Route
        path="/play/:kind/:id"
        element={
          <RequireSignedIn>
            <RequireSetup>
              <RunnerScreen />
            </RequireSetup>
          </RequireSignedIn>
        }
      />
      <Route
        element={
          <RequireSignedIn>
            <RequireSetup>
              <AppShell />
            </RequireSetup>
          </RequireSignedIn>
        }
      >
        <Route index element={<TodayScreen />} />
        <Route path="roadmap" element={<RoadmapScreen />} />
        <Route path="study" element={<StudyScreen />} />
        <Route path="study/:skill" element={<StudySectionScreen />} />
        <Route path="review" element={<ReviewScreen />} />
        <Route path="exam" element={<ExamScreen />} />
        <Route path="coach" element={<CoachScreen />} />
        <Route path="coach/live" element={LIVE_TALK_ENABLED ? <LiveScreen /> : <Navigate to="/coach" replace />} />
        <Route path="report/:id" element={<ReportScreen />} />
        <Route path="friends" element={<FriendsScreen />} />
        <Route path="profile" element={<ProfileScreen />} />
        <Route path="profile/report" element={<ProfileReportScreen />} />
        <Route path="library" element={<LibraryScreen />} />
        <Route path="decks" element={<DecksScreen />} />
        <Route path="decks/:id" element={<DeckScreen />} />
        <Route path="decks/:id/study" element={<StudyDeckScreen />} />
        <Route path="write" element={<WriteScreen />} />
        <Route path="settings" element={<Navigate to="/settings/general" replace />} />
        <Route path="settings/:section" element={<SettingsScreen />} />
        <Route path="whats-new" element={<WhatsNewScreen />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

function Frame() {
  // The frame tells the styles where the tabs sit (data-tabs), so the bottom space is kept only for the bottom bar.
  const { layout } = useTabLayout();
  return (
    <div className="frame" data-tabs={layout}>
      <TitleBar />
      <div className="frame__body">
        <NavigationBridge />
        <AppRoutes />
      </div>
    </div>
  );
}

export default function App() {
  return (
    <LanguageProvider>
      <ToastProvider>
        <UpdateNotice />
        <AuthProvider>
          <AIProvider>
            <AppDataProvider>
              <LookSync />
              <TabLayoutProvider>
                <Frame />
              </TabLayoutProvider>
            </AppDataProvider>
          </AIProvider>
        </AuthProvider>
      </ToastProvider>
    </LanguageProvider>
  );
}
