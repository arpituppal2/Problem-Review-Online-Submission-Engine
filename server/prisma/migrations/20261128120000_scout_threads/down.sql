-- Reversal for 20261128120000_scout_threads.
--
-- Nothing in this migration altered an existing table, so dropping the three
-- new tables restores the previous schema exactly. ScoutConversation was never
-- touched: the fold only copied from it, so the pre-migration app keeps reading
-- the same history after this runs.
--
-- Run by hand, in this order, if the change has to come out:
--   psql "$DATABASE_URL" -f prisma/migrations/20261128120000_scout_threads/down.sql
-- then delete this migration's row from `_prisma_migrations`.

DROP TABLE IF EXISTS "ScoutMessage";
DROP TABLE IF EXISTS "ScoutMemory";
DROP TABLE IF EXISTS "ScoutThread";
