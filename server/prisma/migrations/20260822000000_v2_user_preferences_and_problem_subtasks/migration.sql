-- AlterTable
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "preferences" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "Problem" ADD COLUMN IF NOT EXISTS "subtasks" JSONB DEFAULT '[]';
