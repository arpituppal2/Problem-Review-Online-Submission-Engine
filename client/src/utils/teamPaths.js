/*
  Router-independent workspace path helpers. The global ErrorBoundary can
  classify marketing paths without importing ConfigContext or any provider
  hooks.
*/

export const WORKSPACE_ROUTE_ROOTS = [
  'dashboard',
  'write',
  'inventory',
  'problem',
  'exams',
  'leaderboard',
  'feedback',
  'users',
  'profile',
  'archive',
  'library',
  'hall-of-fame',
  'admin',
  'manager',
  'discussions',
  'settings',
];

const PUBLIC_ROUTE_ROOTS = new Set([
  '',
  'login',
  'register',
  'signup',
  'forgot-password',
  'reset',
  'prose-owner',
]);

export const cleanWorkspaceSlug = (slug) =>
  String(slug || '')
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .split('/')[0]
    .toLowerCase();

export const isWorkspaceRoutePath = (path = '') => {
  const pathname = String(path || '/').split(/[?#]/)[0];
  const first = pathname.replace(/^\/+/, '').split('/')[0] || '';
  return WORKSPACE_ROUTE_ROOTS.includes(first);
};

export const stripWorkspacePrefix = (path = '') => {
  const value = String(path || '/');
  const suffixIndex = value.search(/[?#]/);
  const pathname = suffixIndex === -1 ? value : value.slice(0, suffixIndex);
  const suffix = suffixIndex === -1 ? '' : value.slice(suffixIndex);
  const parts = pathname.replace(/^\/+/, '').split('/').filter(Boolean);
  if (parts.length > 1 && !PUBLIC_ROUTE_ROOTS.has(parts[0]) && WORKSPACE_ROUTE_ROOTS.includes(parts[1])) {
    return `/${parts.slice(1).join('/')}${suffix}`;
  }
  return `${pathname || '/'}${suffix}`;
};

export const workspacePath = (path = '/dashboard', slug = '') => {
  if (!path || typeof path !== 'string') return path;
  if (/^(https?:|mailto:|tel:|#)/i.test(path)) return path;
  const cleanSlug = cleanWorkspaceSlug(slug);
  const stripped = stripWorkspacePrefix(path);
  if (!cleanSlug || !isWorkspaceRoutePath(stripped)) return stripped;
  return `/${cleanSlug}${stripped}`;
};

/* ── Public marketing / auth / static paths ────────────────────────── */
// These surfaces must NEVER be replaced by the server cold-start block: they
// render their own content and degrade gracefully while the backend warms up.
export const MARKETING_PATHS = new Set([
  '/',
  '/login',
  '/register',
  '/signup',
  '/join',
  '/demo',
  '/create-organization',
  '/create-team',
  '/contact',
  '/about',
  '/changelog',
  '/help',
  '/docs',
  '/pricing',
  '/security',
  '/privacy',
  '/terms',
  '/forgot-password',
  '/onboarding/create',
  '/reset',
  '/404',
  '/403',
  '/429',
  '/500',
]);

export const isMarketingPath = (pathname) => {
  const normalized = String(pathname || '')
    .split('?')[0]
    .split('#')[0];
  return MARKETING_PATHS.has(normalized);
};

export const activeWorkspaceSlug = ({ user, organization, isDemo } = {}) =>
  cleanWorkspaceSlug(user?.organization?.slug) ||
  cleanWorkspaceSlug(organization?.slug) ||
  (isDemo ? 'demo' : '');
