import { useLayoutEffect, useRef, type ComponentType } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { BookOpen, Bot, Globe, Home, Layers, LibraryBig, Users } from 'lucide-react';
import { useT } from '../lib/i18n/react';
import { openHub } from '../lib/support';
import { useAuth } from '../state/auth';
import { useAppData } from '../state/appData';
import { useTabLayout } from '../state/tabLayout';
import { GuidedTour } from './Tour';
import { ReminderSync } from './ReminderSync';

// tour names the button for the guided tour (see Tour.tsx).
const TABS: Array<{ to: string; label: string; icon: ComponentType<{ 'aria-hidden'?: boolean }>; end: boolean; ai?: boolean; tour: string }> = [
  { to: '/', label: 'Today', icon: Home, end: true, tour: 'today' },
  { to: '/study', label: 'Self study', icon: LibraryBig, end: false, tour: 'study' },
  { to: '/review', label: 'Review', icon: Layers, end: false, tour: 'review' },
  { to: '/coach', label: 'Coach', icon: Bot, end: false, ai: true, tour: 'coach' },
];

function BottomNav() {
  const t = useT();
  return (
    <nav className="nav" aria-label={t('Main')}>
      {TABS.map((tab) => {
        const Icon = tab.icon;
        return (
          <NavLink
            key={tab.to}
            to={tab.to}
            end={tab.end}
            data-tour={tab.tour}
            className={({ isActive }) => `nav__item ${isActive ? 'is-active' : ''}`}
          >
            <Icon aria-hidden={true} />
            <span>{t(tab.label)}</span>
            {tab.ai && <span className="nav__ai">{t('AI')}</span>}
          </NavLink>
        );
      })}
    </nav>
  );
}

/** The same tabs as a column of icons at the left of the screen, plus the title bar actions (Friends, Library, Hub)
 *  tucked below them. Each button reveals a crisp hover popup indicator so the learner always knows what it opens. */
function SideNav() {
  const t = useT();
  const { mode } = useAuth();
  const { incomingRequests, unseenShares } = useAppData();
  const friendBadge = incomingRequests + unseenShares;

  return (
    <nav className="sidenav" aria-label={t('Main')}>
      <div className="sidenav__group">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const name = t(tab.label);
          return (
            <NavLink
              key={tab.to}
              to={tab.to}
              end={tab.end}
              data-tour={tab.tour}
              aria-label={name}
              className={({ isActive }) => `sidenav__item ${isActive ? 'is-active' : ''}`}
            >
              <Icon aria-hidden={true} />
              <span className="sidenav__tip" aria-hidden="true">
                {name}
              </span>
            </NavLink>
          );
        })}
      </div>

      <div className="sidenav__utilities">
        {mode === 'supabase' && (
          <NavLink
            to="/friends"
            aria-label={friendBadge ? t('Friends, {count} waiting', { count: friendBadge }) : t('Friends')}
            className={({ isActive }) => `sidenav__item ${isActive ? 'is-active' : ''}`}
          >
            <Users aria-hidden={true} />
            {friendBadge > 0 && <span className="sidenav__badge">{friendBadge}</span>}
            <span className="sidenav__tip" aria-hidden="true">
              {t('Friends')}
            </span>
          </NavLink>
        )}
        <NavLink
          to="/library"
          data-tour="library"
          aria-label={t('My library')}
          className={({ isActive }) => `sidenav__item ${isActive ? 'is-active' : ''}`}
        >
          <BookOpen aria-hidden={true} />
          <span className="sidenav__tip" aria-hidden="true">
            {t('My library')}
          </span>
        </NavLink>
        <button type="button" className="sidenav__item" onClick={openHub} aria-label={t('Open the hub')}>
          <Globe aria-hidden={true} />
          <span className="sidenav__tip" aria-hidden="true">
            {t('Open the hub')}
          </span>
        </button>
      </div>
    </nav>
  );
}

export function AppShell() {
  const location = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  const section = location.pathname.split('/')[1] || 'today';
  const { layout } = useTabLayout();

  // Every new page starts at its top, including a sub-page of the same section (a skill or a report).
  // It runs before the frame is painted, so the page never shows at the old scroll position first.
  useLayoutEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [location.pathname]);

  return (
    <div className={`shell${layout === 'sidebar' ? ' shell--side' : ''}`}>
      {/* With the tabs in a sidebar, the column of icons is the first column of the shell, before the page. */}
      {layout === 'sidebar' && <SideNav />}
      <main className="main" ref={mainRef}>
        {/* A section fades in with a CSS animation when it opens. Nothing waits for the old page to leave first, and
            nothing is animated in JavaScript while the new page mounts, so the change does not stutter. */}
        <div key={section} className="shell__page">
          <Outlet />
        </div>
      </main>
      {layout !== 'sidebar' && <BottomNav />}
      <GuidedTour />
      <ReminderSync />
    </div>
  );
}
