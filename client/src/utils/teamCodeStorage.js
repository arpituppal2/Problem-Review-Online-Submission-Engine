const TEAM_CODE_SESSION_KEY = 'pendingTeamCode';
const TEAM_CODE_LOCAL_KEY = 'prose_remember_team_code';
const EMAIL_LOCAL_KEY = 'prose_remember_email';

export const readSavedTeamCode = () => {
  try {
    return localStorage.getItem(TEAM_CODE_LOCAL_KEY) || sessionStorage.getItem(TEAM_CODE_SESSION_KEY) || '';
  } catch {
    return '';
  }
};

export const hasRememberedTeamCode = () => {
  try {
    return Boolean(localStorage.getItem(TEAM_CODE_LOCAL_KEY));
  } catch {
    return false;
  }
};

export const saveTeamCode = (value, persistLocally = false) => {
  const clean = String(value || '').trim().toUpperCase();
  try {
    if (clean) sessionStorage.setItem(TEAM_CODE_SESSION_KEY, clean);
    else sessionStorage.removeItem(TEAM_CODE_SESSION_KEY);

    if (persistLocally && clean) {
      localStorage.setItem(TEAM_CODE_LOCAL_KEY, clean);
    } else {
      localStorage.removeItem(TEAM_CODE_LOCAL_KEY);
    }
  } catch {}
};

export const clearSavedTeamCode = () => {
  try {
    sessionStorage.removeItem(TEAM_CODE_SESSION_KEY);
    localStorage.removeItem(TEAM_CODE_LOCAL_KEY);
  } catch {}
};

export const readSavedEmail = () => {
  try {
    return localStorage.getItem(EMAIL_LOCAL_KEY) || '';
  } catch {
    return '';
  }
};

export const hasRememberedEmail = () => {
  try {
    return Boolean(localStorage.getItem(EMAIL_LOCAL_KEY));
  } catch {
    return false;
  }
};

export const saveEmail = (value, persistLocally = false) => {
  const clean = String(value || '').trim();
  try {
    if (persistLocally && clean) {
      localStorage.setItem(EMAIL_LOCAL_KEY, clean);
    } else {
      localStorage.removeItem(EMAIL_LOCAL_KEY);
    }
  } catch {}
};

export const clearSavedEmail = () => {
  try {
    localStorage.removeItem(EMAIL_LOCAL_KEY);
  } catch {}
};
