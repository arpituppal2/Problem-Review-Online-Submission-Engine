// Static audit checks for the RLS read/write fixes. No database required.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../..', import.meta.url).pathname;
const read = (relative) => readFileSync(join(ROOT, relative), 'utf8');

const current = read('supabase/rls-current-schema.sql');
const migration = read('prisma/migrations/20261221000000_rls_audit_fixes/migration.sql');
const savedViewMigration = read('prisma/migrations/20260922000000_saved_view_rls/migration.sql');
const compiledPdfMigration = read('prisma/migrations/20260922010000_compiled_pdf_rls/migration.sql');
const peerMigration = read('prisma/migrations/20260924000000_peer_rls_fix/migration.sql');

const policyBlock = (sql, name) => {
  const match = sql.match(new RegExp(`create\\s+policy\\s+"${name}"[\\s\\S]*?;`, 'i'));
  return match?.[0] || '';
};

describe('RLS audit fixes', () => {
  it('keeps full User rows self-only and exposes a narrow peer directory view', () => {
    for (const sql of [current, migration]) {
      const policy = policyBlock(sql, 'user_select_self');
      expect(policy).toMatch(/app_owns_user/);
      expect(policy).toMatch(/app_is_global_admin/);
      expect(policy).not.toMatch(/app_org_peer/);
      expect(sql).toMatch(/create\s+view\s+public\.app_user_directory/i);
      expect(sql).toMatch(/"firstName"[\s\S]*"lastName"[\s\S]*initials/i);
      expect(sql).not.toMatch(/app_user_directory[\s\S]{0,300}"password"/i);
      // The server role keeps peer rows for Prisma joins, while the Supabase
      // data API roles lose direct SELECT on the full User table.
      expect(sql).toMatch(/user_select_server_peer[\s\S]{0,300}app_org_peer/i);
      expect(sql).toMatch(/revoke\s+select\s+on\s+"User"\s+from\s+authenticated/i);
      expect(sql).toMatch(/revoke\s+select\s+on\s+"User"\s+from\s+anon/i);
    }
  });

  it('requires conversation membership for DM reads and adds message update', () => {
    for (const sql of [current, migration]) {
      expect(policyBlock(sql, 'dconv_select')).toMatch(/rls_conversation_member/);
      expect(policyBlock(sql, 'dmessage_select')).toMatch(/rls_conversation_member/);
      expect(policyBlock(sql, 'dmessage_update')).toMatch(/rls_conversation_member/);
      expect(policyBlock(sql, 'dconvmember_update')).toMatch(/app_owns_user/);
    }
  });

  it('restricts invites and password resets to managers or the target', () => {
    for (const sql of [current, migration]) {
      expect(policyBlock(sql, 'workspace_invite_select')).toMatch(/app_org_write/);
      expect(policyBlock(sql, 'pr_select')).toMatch(/app_owns_user/);
      expect(policyBlock(sql, 'pr_select')).toMatch(/app_org_write/);
      expect(policyBlock(sql, 'pr_select')).not.toMatch(/app_org_access/);
    }
  });

  it('limits compiled PDF reads to the owner or exams-page access, not every member', () => {
    expect(policyBlock(migration, 'compiledpdf_select')).toMatch(/app_current_user_id\(\) = "ownerId"/);
    expect(policyBlock(migration, 'compiledpdf_select')).toMatch(/rls_page_access\("organizationId", 'exams'\)/);
    expect(policyBlock(migration, 'compiledpdf_select')).not.toMatch(/OR \("organizationId" IS NOT NULL AND app_org_access/);
    expect(policyBlock(compiledPdfMigration, 'compiledpdf_select')).not.toMatch(/app_org_access/);

    for (const sql of [savedViewMigration, migration]) {
      expect(policyBlock(sql, 'savedview_insert')).toMatch(/app_owns_user\("createdById"::text\)/);
      expect(policyBlock(sql, 'savedview_update')).toMatch(/app_owns_user\("createdById"::text\)/);
      expect(policyBlock(sql, 'savedview_delete')).toMatch(/app_owns_user\("createdById"::text\)/);
    }
  });

  it('allows member writes for attempts, appeals, votes, reactions, and support messages', () => {
    for (const sql of [current, migration]) {
      expect(policyBlock(sql, 'review_attempt_delete')).toMatch(/app_owns_user\("userId"::text\)/);
      expect(policyBlock(sql, 'review_attempt_insert')).toMatch(/app_owns_user\("userId"::text\)/);
      expect(policyBlock(sql, 'eloappeal_insert')).toMatch(/app_owns_user\("requestedById"::text\)/);
      expect(policyBlock(sql, 'eloappeal_update')).toMatch(/app_owns_user\("requestedById"::text\)/);
      expect(policyBlock(sql, 'dvote_insert')).toMatch(/DiscussionPost/);
      expect(policyBlock(sql, 'dreact_insert')).toMatch(/DiscussionPost/);
      expect(policyBlock(sql, 'ticketmsg_insert')).toMatch(/SupportTicket/);
    }
  });

  it('limits peer predicate to approved same-workspace members', () => {
    expect(peerMigration).toMatch(/theirs\.status\s*=\s*'approved'/);
    expect(peerMigration).not.toMatch(/from "Problem"|from "Feedback"/);
  });
});
