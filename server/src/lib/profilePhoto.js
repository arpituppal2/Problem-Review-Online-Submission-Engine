// Profile photos are small avatars stored inline on `User.photoUrl` as a
// `data:image/...;base64,…` string. Inlining is the codebase convention for
// user-supplied images (item attachments ride inside the problem's LaTeX the
// same way), and it keeps avatars working in demo mode and on a deploy with no
// Supabase storage configured.
//
// The ceiling is the security-relevant part: `/auth/me` ships the column on
// every boot, so without a cap a crafted request could park megabytes into a
// row the client downloads continuously. The client downscales to 256×256
// before upload, so real photos land an order of magnitude below this.
export const PROFILE_PHOTO_MAX_CHARS = 400_000;

const DATA_URL_RE = /^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

const TOO_LARGE = 'That photo is too large. Choose an image under 300 KB.';
const WRONG_TYPE = 'Profile photos must be a PNG, JPEG, or WebP image.';

/**
 * Normalizes a `PUT /user/profile` photoUrl payload.
 *
 *   undefined → { value: undefined }  leave the stored photo untouched
 *   null/''   → { value: null }       remove the photo
 *   data URL  → { value: <string> }   store it
 *   anything else → { error }         reject the request
 */
export const normalizeProfilePhoto = (value) => {
  if (value === undefined) return { value: undefined };
  if (value === null || value === '') return { value: null };
  const raw = String(value).trim();
  if (raw.length > PROFILE_PHOTO_MAX_CHARS) return { error: TOO_LARGE };
  if (!DATA_URL_RE.test(raw)) return { error: WRONG_TYPE };
  return { value: raw };
};
