-- Profile photos: small inline data-URL avatars (PNG/JPEG/WebP) on User.
-- See server/src/lib/profilePhoto.js for the shape/size policy.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "photoUrl" TEXT;
