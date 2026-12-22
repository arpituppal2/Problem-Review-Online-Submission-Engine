import React, { useEffect, useState } from 'react';
import api from '../../utils/api.js';
import { useAuth } from '../../utils/AuthContext.jsx';
import { getApiErrorMessage } from '../../lib/apiError.js';
import { useProfilePhotoUpload } from '../../utils/profilePhoto.js';
import { Dialog } from '../ui/Dialog.jsx';
import { Button } from '../ui/Button.jsx';

const initialsOf = (firstName, lastName) =>
  `${(firstName || '').trim().charAt(0)}${(lastName || '').trim().charAt(0)}`.toUpperCase() || '?';

/**
 * Edit profile — the fields the profile page shows, edited where they are
 * shown. The server owns the rules (author-code uniqueness, 1–3 characters,
 * display-ID regeneration), so its message is surfaced rather than re-worded.
 */
export default function EditProfileDialog({ open, profile, onClose, onSaved }) {
  const { applyUserPatch } = useAuth() || {};
  const [form, setForm] = useState({ firstName: '', lastName: '', initials: '', mathExp: '' });
  const [photo, setPhoto] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setForm({
      firstName: profile?.firstName || '',
      lastName: profile?.lastName || '',
      initials: profile?.initials || '',
      mathExp: profile?.mathExp || '',
    });
    setPhoto(profile?.photoUrl || '');
    setError('');
    // Only reset when the dialog opens: re-reading `profile` mid-edit would
    // discard what the person is typing after a background refresh.
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const upload = useProfilePhotoUpload({
    onSaved: (url) => {
      setPhoto(url || '');
      onSaved?.({ photoUrl: url || null });
    },
  });

  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  const save = async (event) => {
    event.preventDefault();
    const firstName = form.firstName.trim();
    const lastName = form.lastName.trim();
    const initials = form.initials.trim().toUpperCase();
    const mathExp = form.mathExp.trim();
    if (!firstName && !lastName) {
      setError('Enter a first or last name so people can recognise you.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const { data } = await api.put('/user/profile', {
        firstName,
        lastName,
        mathExp,
        ...(initials ? { initials } : {}),
      });
      applyUserPatch?.({
        firstName,
        lastName,
        mathExp,
        ...(data?.initials ? { initials: data.initials } : initials ? { initials } : {}),
        ...(data?.photoUrl !== undefined ? { photoUrl: data.photoUrl } : {}),
      });
      onSaved?.(data || { firstName, lastName, mathExp, initials });
      onClose?.();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not save your profile. Try again.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Edit profile"
      closeButton
      className="v2-edit-profile"
      footer={
        <>
          <button type="button" className="btn secondary" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <Button variant="primary" type="submit" form="v2-edit-profile-form" busy={saving}>
            {saving ? 'Saving…' : 'Save profile'}
          </Button>
        </>
      }
    >
      <form id="v2-edit-profile-form" className="v2-edit-profile__form" onSubmit={save}>
        <div className="v2-edit-profile__photo">
          <span className="v2-edit-profile__avatar" aria-hidden="true">
            {photo ? <img src={photo} alt="" /> : initialsOf(form.firstName, form.lastName)}
          </span>
          <div className="v2-edit-profile__photo-copy">
            <div className="v2-edit-profile__photo-row">
              <button
                type="button"
                className="btn secondary"
                onClick={upload.openPicker}
                disabled={upload.busy}
              >
                {upload.busy ? 'Saving…' : photo ? 'Change photo' : 'Add photo'}
              </button>
              {photo ? (
                <button
                  type="button"
                  className="ghost"
                  onClick={upload.removePhoto}
                  disabled={upload.busy}
                >
                  Remove
                </button>
              ) : null}
              <input
                ref={upload.inputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                hidden
                onChange={upload.handleFile}
              />
            </div>
            <p className="v2-field__hint">Square images work best — we crop and shrink it.</p>
            {upload.error ? (
              <p className="v2-field__error" role="alert">
                {upload.error}
              </p>
            ) : null}
          </div>
        </div>

        <div className="v2-edit-profile__grid">
          <label className="v2-field">
            <span className="v2-field__label">First name</span>
            <input
              className="v2-field__input"
              value={form.firstName}
              onChange={set('firstName')}
              autoComplete="given-name"
            />
          </label>
          <label className="v2-field">
            <span className="v2-field__label">Last name</span>
            <input
              className="v2-field__input"
              value={form.lastName}
              onChange={set('lastName')}
              autoComplete="family-name"
            />
          </label>
        </div>

        <label className="v2-field">
          <span className="v2-field__label">Author code</span>
          <input
            className="v2-field__input v2-edit-profile__code"
            value={form.initials}
            onChange={(event) =>
              setForm((current) => ({
                ...current,
                initials: event.target.value.toUpperCase().slice(0, 3),
              }))
            }
            autoCapitalize="characters"
            maxLength={3}
            placeholder="MC"
          />
          <span className="v2-field__hint">
            1–3 letters or digits. It prefixes the IDs of problems you author; changing it moves those
            IDs with you.
          </span>
        </label>

        <label className="v2-field">
          <span className="v2-field__label">Background</span>
          <textarea
            className="v2-field__input v2-edit-profile__textarea"
            rows={3}
            maxLength={400}
            value={form.mathExp}
            onChange={set('mathExp')}
            placeholder="e.g. Coach for the Riverside olympiad team; number theory and combinatorics."
          />
          <span className="v2-field__hint">
            {form.mathExp.trim().length}/400 · Shown under your name on your profile.
          </span>
        </label>

        {error ? (
          <p className="v2-field__error" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}
