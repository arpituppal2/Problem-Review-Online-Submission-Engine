// Supabase Storage for student proof files. Proof uploads used to land on the
// local filesystem (uploads/live/…), which Railway wipes on every redeploy —
// a student's photographed work would silently vanish. Storage is durable at
// $0 (free tier ~1 GB) and needs no new dependency (@supabase/supabase-js is
// already the auth client). The bucket is PRIVATE: students never touch
// storage directly; every read/write goes through the app's auth-gated routes,
// so no storage RLS policies are required for the app path.
//
// Every helper returns null/undefined when Supabase is unconfigured so the
// live routes can fall back to local disk for local dev and the demo proxy.
import { getSupabaseAdmin } from './supabase.js';

export const PROOF_BUCKET = 'proofs';

export const storageReady = () => Boolean(getSupabaseAdmin());

// Lazy, idempotent bucket creation. Service-role clients may create buckets;
// an existing bucket surfaces as an error we swallow. Returns true when the
// bucket exists (or was just created) and false when storage is unconfigured.
export const ensureProofBucket = async () => {
  const admin = getSupabaseAdmin();
  if (!admin) return false;
  try {
    await admin.storage.createBucket(PROOF_BUCKET, { public: false });
  } catch {
    // Bucket already exists or we lack create rights — both are fine here.
  }
  return true;
};

// Uploads `body` (Buffer) at `key` under the proofs bucket. Returns the stored
// path on success, or null when storage is unconfigured or the write failed
// (callers fall back to local disk). Retries once after ensuring the bucket.
export const uploadProof = async (key, body, contentType) => {
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  const attempt = async () =>
    admin.storage.from(PROOF_BUCKET).upload(key, body, {
      contentType: contentType || 'application/octet-stream',
      upsert: true,
    });
  let { data, error } = await attempt();
  if (error) {
    await ensureProofBucket();
    ({ data, error } = await attempt());
  }
  if (error) return null;
  return data?.path || key;
};

// Downloads the file at `key` as a Buffer, or null when unconfigured/missing.
export const downloadProof = async (key) => {
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  const { data, error } = await admin.storage.from(PROOF_BUCKET).download(key);
  if (error || !data) return null;
  const buf = Buffer.from(await data.arrayBuffer());
  return buf;
};
