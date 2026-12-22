CREATE TABLE IF NOT EXISTS "DiscussionBoard" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "isDefault" BOOLEAN NOT NULL DEFAULT false,
  "archivedAt" TIMESTAMP(3),
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DiscussionBoard_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "DiscussionBoardRequest" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "requesterId" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'pending',
  "reviewedById" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DiscussionBoardRequest_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "DiscussionPost" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "boardId" TEXT,
  "authorId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "titleCiphertext" TEXT,
  "body" TEXT NOT NULL,
  "bodyCiphertext" TEXT,
  "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "mentionTokens" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "isDeleted" BOOLEAN NOT NULL DEFAULT false,
  "deletedById" TEXT,
  "deletedAt" TIMESTAMP(3),
  "isArchived" BOOLEAN NOT NULL DEFAULT false,
  "archivedById" TEXT,
  "archivedAt" TIMESTAMP(3),
  "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DiscussionPost_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "DiscussionComment" (
  "id" TEXT NOT NULL,
  "postId" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "parentId" TEXT,
  "body" TEXT NOT NULL,
  "bodyCiphertext" TEXT,
  "isDeleted" BOOLEAN NOT NULL DEFAULT false,
  "deletedById" TEXT,
  "deletedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DiscussionComment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "DiscussionVote" (
  "id" TEXT NOT NULL,
  "postId" TEXT,
  "commentId" TEXT,
  "userId" TEXT NOT NULL,
  "value" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DiscussionVote_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "DiscussionReaction" (
  "id" TEXT NOT NULL,
  "postId" TEXT,
  "commentId" TEXT,
  "userId" TEXT NOT NULL,
  "reaction" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DiscussionReaction_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "DiscussionMention" (
  "id" TEXT NOT NULL,
  "postId" TEXT NOT NULL,
  "problemId" TEXT,
  "testId" TEXT,
  "token" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DiscussionMention_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "DiscussionConversation" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "title" TEXT,
  "titleCiphertext" TEXT,
  "isGroup" BOOLEAN NOT NULL DEFAULT false,
  "createdById" TEXT NOT NULL,
  "lastMessageAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DiscussionConversation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "DiscussionConversationMember" (
  "id" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "lastReadAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DiscussionConversationMember_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "DiscussionMessage" (
  "id" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "senderId" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "bodyCiphertext" TEXT,
  "isDeleted" BOOLEAN NOT NULL DEFAULT false,
  "deletedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DiscussionMessage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "DiscussionBoard_organizationId_slug_key" ON "DiscussionBoard"("organizationId", "slug");
CREATE UNIQUE INDEX IF NOT EXISTS "DiscussionVote_postId_userId_key" ON "DiscussionVote"("postId", "userId");
CREATE UNIQUE INDEX IF NOT EXISTS "DiscussionVote_commentId_userId_key" ON "DiscussionVote"("commentId", "userId");
CREATE UNIQUE INDEX IF NOT EXISTS "DiscussionReaction_postId_userId_reaction_key" ON "DiscussionReaction"("postId", "userId", "reaction");
CREATE UNIQUE INDEX IF NOT EXISTS "DiscussionReaction_commentId_userId_reaction_key" ON "DiscussionReaction"("commentId", "userId", "reaction");
CREATE UNIQUE INDEX IF NOT EXISTS "DiscussionConversationMember_conversationId_userId_key" ON "DiscussionConversationMember"("conversationId", "userId");

CREATE INDEX IF NOT EXISTS "DiscussionBoard_organizationId_idx" ON "DiscussionBoard"("organizationId");
CREATE INDEX IF NOT EXISTS "DiscussionBoard_slug_idx" ON "DiscussionBoard"("slug");
CREATE INDEX IF NOT EXISTS "DiscussionBoardRequest_organizationId_idx" ON "DiscussionBoardRequest"("organizationId");
CREATE INDEX IF NOT EXISTS "DiscussionBoardRequest_requesterId_idx" ON "DiscussionBoardRequest"("requesterId");
CREATE INDEX IF NOT EXISTS "DiscussionBoardRequest_status_idx" ON "DiscussionBoardRequest"("status");
CREATE INDEX IF NOT EXISTS "DiscussionPost_organizationId_idx" ON "DiscussionPost"("organizationId");
CREATE INDEX IF NOT EXISTS "DiscussionPost_boardId_idx" ON "DiscussionPost"("boardId");
CREATE INDEX IF NOT EXISTS "DiscussionPost_authorId_idx" ON "DiscussionPost"("authorId");
CREATE INDEX IF NOT EXISTS "DiscussionPost_isArchived_idx" ON "DiscussionPost"("isArchived");
CREATE INDEX IF NOT EXISTS "DiscussionPost_lastActivityAt_idx" ON "DiscussionPost"("lastActivityAt");
CREATE INDEX IF NOT EXISTS "DiscussionPost_createdAt_idx" ON "DiscussionPost"("createdAt");
CREATE INDEX IF NOT EXISTS "DiscussionComment_postId_idx" ON "DiscussionComment"("postId");
CREATE INDEX IF NOT EXISTS "DiscussionComment_authorId_idx" ON "DiscussionComment"("authorId");
CREATE INDEX IF NOT EXISTS "DiscussionComment_parentId_idx" ON "DiscussionComment"("parentId");
CREATE INDEX IF NOT EXISTS "DiscussionComment_createdAt_idx" ON "DiscussionComment"("createdAt");
CREATE INDEX IF NOT EXISTS "DiscussionVote_postId_idx" ON "DiscussionVote"("postId");
CREATE INDEX IF NOT EXISTS "DiscussionVote_commentId_idx" ON "DiscussionVote"("commentId");
CREATE INDEX IF NOT EXISTS "DiscussionVote_userId_idx" ON "DiscussionVote"("userId");
CREATE INDEX IF NOT EXISTS "DiscussionReaction_postId_idx" ON "DiscussionReaction"("postId");
CREATE INDEX IF NOT EXISTS "DiscussionReaction_commentId_idx" ON "DiscussionReaction"("commentId");
CREATE INDEX IF NOT EXISTS "DiscussionReaction_userId_idx" ON "DiscussionReaction"("userId");
CREATE INDEX IF NOT EXISTS "DiscussionMention_postId_idx" ON "DiscussionMention"("postId");
CREATE INDEX IF NOT EXISTS "DiscussionMention_problemId_idx" ON "DiscussionMention"("problemId");
CREATE INDEX IF NOT EXISTS "DiscussionMention_testId_idx" ON "DiscussionMention"("testId");
CREATE INDEX IF NOT EXISTS "DiscussionMention_token_idx" ON "DiscussionMention"("token");
CREATE INDEX IF NOT EXISTS "DiscussionConversation_organizationId_idx" ON "DiscussionConversation"("organizationId");
CREATE INDEX IF NOT EXISTS "DiscussionConversation_createdById_idx" ON "DiscussionConversation"("createdById");
CREATE INDEX IF NOT EXISTS "DiscussionConversation_lastMessageAt_idx" ON "DiscussionConversation"("lastMessageAt");
CREATE INDEX IF NOT EXISTS "DiscussionConversationMember_conversationId_idx" ON "DiscussionConversationMember"("conversationId");
CREATE INDEX IF NOT EXISTS "DiscussionConversationMember_userId_idx" ON "DiscussionConversationMember"("userId");
CREATE INDEX IF NOT EXISTS "DiscussionMessage_conversationId_idx" ON "DiscussionMessage"("conversationId");
CREATE INDEX IF NOT EXISTS "DiscussionMessage_senderId_idx" ON "DiscussionMessage"("senderId");
CREATE INDEX IF NOT EXISTS "DiscussionMessage_createdAt_idx" ON "DiscussionMessage"("createdAt");

DO $$ BEGIN
  ALTER TABLE "DiscussionBoard" ADD CONSTRAINT "DiscussionBoard_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DiscussionBoardRequest" ADD CONSTRAINT "DiscussionBoardRequest_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DiscussionBoardRequest" ADD CONSTRAINT "DiscussionBoardRequest_requesterId_fkey"
    FOREIGN KEY ("requesterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DiscussionPost" ADD CONSTRAINT "DiscussionPost_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DiscussionPost" ADD CONSTRAINT "DiscussionPost_boardId_fkey"
    FOREIGN KEY ("boardId") REFERENCES "DiscussionBoard"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DiscussionPost" ADD CONSTRAINT "DiscussionPost_authorId_fkey"
    FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DiscussionComment" ADD CONSTRAINT "DiscussionComment_postId_fkey"
    FOREIGN KEY ("postId") REFERENCES "DiscussionPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DiscussionComment" ADD CONSTRAINT "DiscussionComment_authorId_fkey"
    FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DiscussionComment" ADD CONSTRAINT "DiscussionComment_parentId_fkey"
    FOREIGN KEY ("parentId") REFERENCES "DiscussionComment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DiscussionVote" ADD CONSTRAINT "DiscussionVote_postId_fkey"
    FOREIGN KEY ("postId") REFERENCES "DiscussionPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DiscussionVote" ADD CONSTRAINT "DiscussionVote_commentId_fkey"
    FOREIGN KEY ("commentId") REFERENCES "DiscussionComment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DiscussionVote" ADD CONSTRAINT "DiscussionVote_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DiscussionReaction" ADD CONSTRAINT "DiscussionReaction_postId_fkey"
    FOREIGN KEY ("postId") REFERENCES "DiscussionPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DiscussionReaction" ADD CONSTRAINT "DiscussionReaction_commentId_fkey"
    FOREIGN KEY ("commentId") REFERENCES "DiscussionComment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DiscussionReaction" ADD CONSTRAINT "DiscussionReaction_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DiscussionMention" ADD CONSTRAINT "DiscussionMention_postId_fkey"
    FOREIGN KEY ("postId") REFERENCES "DiscussionPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DiscussionMention" ADD CONSTRAINT "DiscussionMention_problemId_fkey"
    FOREIGN KEY ("problemId") REFERENCES "Problem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DiscussionMention" ADD CONSTRAINT "DiscussionMention_testId_fkey"
    FOREIGN KEY ("testId") REFERENCES "Test"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DiscussionConversation" ADD CONSTRAINT "DiscussionConversation_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DiscussionConversation" ADD CONSTRAINT "DiscussionConversation_createdById_fkey"
    FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DiscussionConversationMember" ADD CONSTRAINT "DiscussionConversationMember_conversationId_fkey"
    FOREIGN KEY ("conversationId") REFERENCES "DiscussionConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DiscussionConversationMember" ADD CONSTRAINT "DiscussionConversationMember_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DiscussionMessage" ADD CONSTRAINT "DiscussionMessage_conversationId_fkey"
    FOREIGN KEY ("conversationId") REFERENCES "DiscussionConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "DiscussionMessage" ADD CONSTRAINT "DiscussionMessage_senderId_fkey"
    FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
