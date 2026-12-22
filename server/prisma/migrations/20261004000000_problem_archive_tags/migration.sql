-- Archive tags for Problem (free-form labels like "LAMT 2026")
ALTER TABLE "Problem" ADD COLUMN "archiveTags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
