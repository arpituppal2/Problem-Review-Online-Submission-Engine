/*
  Member onboarding — free workspace settings.

  Linear gates a welcome message, announcements and a default home view behind
  Enterprise. PROSE stores the same three choices in the workspace settings
  JSON (no plan check): a welcome banner and one announcement shown on Home,
  plus the view a member lands on after signing in.

  Everything here is presentation state. The server already merges
  `settings.memberOnboarding` through PATCH /organizations/:id/settings.
*/

export const MAX_WELCOME_MESSAGE = 600;
export const MAX_ANNOUNCEMENT_MESSAGE = 600;

export const HOME_VIEWS = Object.freeze([
  { id: 'home', label: 'Home', path: '/home' },
  { id: 'inbox', label: 'Inbox', path: '/inbox' },
  { id: 'inventory', label: 'Problem Inventory', path: '/inventory' },
  { id: 'exams', label: 'Exams', path: '/exams' },
  { id: 'leaderboard', label: 'Leaderboard', path: '/leaderboard' },
]);

export const DEFAULT_MEMBER_ONBOARDING = Object.freeze({
  welcomeMessage: '',
  announcement: null,
  defaultHome: 'home',
});

const trimText = (value, max) =>
  String(value ?? '')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, max);

const textHash = (value) => {
  let hash = 0;
  const text = String(value || '');
  for (let index = 0; index < text.length; index += 1) {
    hash = (hash * 31 + text.charCodeAt(index)) >>> 0;
  }
  return hash.toString(36);
};

export const homeView = (id) =>
  HOME_VIEWS.find((view) => view.id === id) || HOME_VIEWS[0];

export function normalizeMemberOnboarding(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const announcementSource =
    source.announcement && typeof source.announcement === 'object'
      ? source.announcement
      : typeof source.announcement === 'string'
        ? { message: source.announcement }
        : null;
  const announcementMessage = trimText(announcementSource?.message, MAX_ANNOUNCEMENT_MESSAGE);
  const welcomeMessage = trimText(source.welcomeMessage, MAX_WELCOME_MESSAGE);
  const defaultHome = HOME_VIEWS.some((view) => view.id === source.defaultHome)
    ? source.defaultHome
    : 'home';

  return {
    welcomeMessage,
    announcement: announcementMessage
      ? {
          id: String(announcementSource?.id || `announcement-${textHash(announcementMessage)}`),
          message: announcementMessage,
          createdAt: announcementSource?.createdAt || null,
        }
      : null,
    defaultHome,
  };
}

export const readMemberOnboarding = (organization) =>
  normalizeMemberOnboarding(organization?.settings?.memberOnboarding);

export const welcomeStorageKey = (organizationId, message) =>
  `prose:member-onboarding:welcome:${organizationId || 'workspace'}:${textHash(message)}`;

export const announcementStorageKey = (organizationId, announcementId) =>
  `prose:member-onboarding:announcement:${organizationId || 'workspace'}:${announcementId}`;

const readDismissed = (key) => {
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
};

export const isMemberOnboardingDismissed = (key) => (key ? readDismissed(key) : false);

export const dismissMemberOnboarding = (key) => {
  try {
    window.localStorage.setItem(key, '1');
  } catch {
    /* storage can be unavailable; dismissal still holds for this render */
  }
};

export const defaultHomePath = (organization) =>
  homeView(readMemberOnboarding(organization).defaultHome).path;

export const signedInLandingPath = (user) =>
  user?.ownerMode ? '/prose-owner' : defaultHomePath(user?.organization);
