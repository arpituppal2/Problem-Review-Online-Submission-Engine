import api from './api';

/* ─── Passkey express login (client half) ─────────────────────────
   Endpoints (JSON in/out; the server half is built to this contract):
     POST /auth/passkey/register-options  (fresh password session is the auth)
     POST /auth/passkey/register-verify   (body: startRegistration output)
     POST /auth/passkey/login-options     (body: { identifier, tournamentCode })
     POST /auth/passkey/login-verify      (body: startAuthentication output
                                           + identifier/tournamentCode context;
                                           returns the standard { token, user }
                                           session, identical to /auth/login)
   "none" (unknown identifier / no credential) is a normal no-op, NOT an
   error — every failure degrades silently to the password form. Only public
   keys ever reach the server; biometric data never leaves the device.
*/

export const PASSKEY_NEVER_ASK_KEY = 'prosePasskeyNeverAsk';
export const PASSKEY_DEVICE_ENROLLED_KEY = 'prosePasskeyDeviceEnrolled';

export const isPasskeySupported = () =>
  typeof window !== 'undefined' && !!window.PublicKeyCredential;

/* True only if user explicitly clicked "Don't ask again on this device".
   Defaults to false for everyone. */
export const hasDeclinedPasskeyPrompt = () => {
  try {
    return localStorage.getItem(PASSKEY_NEVER_ASK_KEY) === '1';
  } catch {
    return false;
  }
};

/* Sets the "Don't ask again on this device" preference. */
export const markPasskeyNeverAsk = () => {
  try {
    localStorage.setItem(PASSKEY_NEVER_ASK_KEY, '1');
  } catch {}
};

/* Checks if a passkey has already been successfully enrolled ON THIS SPECIFIC DEVICE. */
export const isPasskeyEnrolledOnDevice = () => {
  try {
    return localStorage.getItem(PASSKEY_DEVICE_ENROLLED_KEY) === '1';
  } catch {
    return false;
  }
};

/* Marks that this specific device has enrolled a passkey. */
export const markPasskeyEnrolledOnDevice = () => {
  try {
    localStorage.setItem(PASSKEY_DEVICE_ENROLLED_KEY, '1');
  } catch {}
};

/* Backward compatible alias */
export const markPasskeyPromptResolved = markPasskeyNeverAsk;

const unwrapOptions = (data) => data?.options ?? data;

/* Probe: does this identifier have a passkey? Returns the WebAuthn options
   JSON, or null when there is nothing to express-login with. Never throws. */
export const fetchPasskeyLoginOptions = async (identifier, tournamentCode) => {
  const id = String(identifier || '').trim();
  if (!id) return null;
  try {
    const res = await api.post('/auth/passkey/login-options', {
      identifier: id,
      tournamentCode,
    });
    if (res.data?.none === true || res.data?.available === false) return null;
    const optionsJSON = unwrapOptions(res.data);
    if (!optionsJSON?.challenge) return null;
    // Identifier-scoped match with zero credentials listed = "none".
    if (Array.isArray(optionsJSON.allowCredentials) && optionsJSON.allowCredentials.length === 0) {
      return null;
    }
    return optionsJSON;
  } catch {
    // 404 (no credential) and every other failure: silent no-op.
    return null;
  }
};

export const verifyPasskeyLogin = async ({ identifier, tournamentCode, assertion }) => {
  const res = await api.post('/auth/passkey/login-verify', {
    identifier: String(identifier || '').trim(),
    tournamentCode,
    ...assertion,
  });
  return res.data;
};

/* Account-level passkey count, for deciding whether to offer enrollment.
   `count` is the number of passkeys on the ACCOUNT, not on this device, so a
   passkey enrolled elsewhere is visible here. `known` is false when the
   lookup could not be made — callers must not read that as "no passkeys"
   (the sign-in offer suppresses itself, the Settings card still offers a
   manual enrollment). Never throws. */
export const fetchPasskeyStatus = async () => {
  try {
    const res = await api.get('/auth/passkey/status');
    return {
      known: true,
      supported: res.data?.supported === true,
      count: Number(res.data?.count) || 0,
      credentials: Array.isArray(res.data?.credentials) ? res.data.credentials : [],
    };
  } catch {
    return { known: false, supported: false, count: 0, credentials: [] };
  }
};

export const deletePasskeyCredential = async (id) => {
  const res = await api.delete(`/auth/passkey/credentials/${id}`);
  return res.data;
};

export const fetchPasskeyRegistrationOptions = async () => {
  const res = await api.post('/auth/passkey/register-options', {});
  return unwrapOptions(res.data);
};

export const verifyPasskeyRegistration = async (attestation) => {
  const res = await api.post('/auth/passkey/register-verify', { ...attestation });
  return res.data;
};
