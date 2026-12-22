import { useRef, useState } from 'react';
import api from './api';
import { getApiErrorMessage } from '../lib/apiError.js';

// Profile photos are stored inline on the user row as a small data URL (see
// server/src/lib/profilePhoto.js). Downscaling on the client is what keeps
// that honest: a 256px square JPEG is ~15–40 KB, while a phone photo is
// 3–8 MB, and /auth/me ships the stored value on every boot.
export const PROFILE_PHOTO_MAX_INPUT_BYTES = 8 * 1024 * 1024;
export const PROFILE_PHOTO_SIZE = 256;

const ACCEPTED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

const readAsDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read that image.'));
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(file);
  });

const loadImage = (src) =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onerror = () => reject(new Error('Could not read that image.'));
    image.onload = () => resolve(image);
    image.src = src;
  });

/**
 * Turns a picked file into a square, downscaled JPEG data URL (center crop so
 * faces aren't stretched). Throws with a message that is safe to show.
 */
export const fileToProfilePhotoDataUrl = async (file) => {
  if (!file) throw new Error('Choose an image file.');
  if (!ACCEPTED_TYPES.has(file.type)) {
    throw new Error('Profile photos must be a PNG, JPEG, WebP, or GIF image.');
  }
  if (file.size > PROFILE_PHOTO_MAX_INPUT_BYTES) {
    throw new Error('Images must be 8 MB or smaller.');
  }
  const raw = await readAsDataUrl(file);
  const image = await loadImage(raw);
  const side = PROFILE_PHOTO_SIZE;
  const canvas = document.createElement('canvas');
  canvas.width = side;
  canvas.height = side;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not process that image.');
  // GIF/PNG transparency would turn black in JPEG; fill white first.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, side, side);
  const scale = Math.max(side / image.width, side / image.height);
  const width = Math.round(image.width * scale);
  const height = Math.round(image.height * scale);
  ctx.drawImage(image, Math.round((side - width) / 2), Math.round((side - height) / 2), width, height);
  return canvas.toDataURL('image/jpeg', 0.85);
};

/**
 * Owns the hidden file input, the busy flag, and the error message that both
 * photo surfaces (profile hero + Settings) share. `onSaved(dataUrl | null)`
 * runs after the server accepted the change.
 */
export const useProfilePhotoUpload = ({ onSaved } = {}) => {
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const openPicker = () => {
    setError('');
    inputRef.current?.click();
  };

  const handleFile = async (event) => {
    const file = event.target.files?.[0];
    // Reset so picking the same file twice still fires change.
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const photoUrl = await fileToProfilePhotoDataUrl(file);
      await api.put('/user/profile', { photoUrl });
      await onSaved?.(photoUrl);
    } catch (err) {
      setError(err?.message?.startsWith('Profile photos') || err?.message?.startsWith('Images')
        ? err.message
        : getApiErrorMessage(err, 'Could not save that photo. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  const removePhoto = async () => {
    setBusy(true);
    setError('');
    try {
      await api.put('/user/profile', { photoUrl: null });
      await onSaved?.(null);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not remove that photo. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  return { inputRef, busy, error, openPicker, handleFile, removePhoto, clearError: () => setError('') };
};
