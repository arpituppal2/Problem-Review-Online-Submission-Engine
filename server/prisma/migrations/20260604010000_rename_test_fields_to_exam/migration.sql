-- Rename testId → examId in DiscussionMention
ALTER TABLE "DiscussionMention" RENAME COLUMN "testId" TO "examId";

-- Rename testId → examId in TestComment
ALTER TABLE "TestComment" RENAME COLUMN "testId" TO "examId";

-- Rename testId → examId in TestsolveSession
ALTER TABLE "TestsolveSession" RENAME COLUMN "testId" TO "examId";

-- Rename testId → examId in OfficialPlacement
ALTER TABLE "OfficialPlacement" RENAME COLUMN "testId" TO "examId";
