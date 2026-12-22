// One-off repair: link a Supabase identity for every user whose
// `supabaseUserId` is NULL.
//
// Such rows cannot authenticate in production: the auth middleware rejects
// app JWTs that do not resolve to a Supabase-bridged user, so those accounts
// saw a permanent "Invalid token" even with a freshly-issued token. New logins
// self-heal through ensureSupabaseIdentity, but this script repairs accounts
// that are currently locked out without waiting for them to hit a request.
//
//   node src/scripts/bridge-supabase-users.js           # dry run (default)
//   node src/scripts/bridge-supabase-users.js --apply   # create/link identities
import prisma from '../lib/db.js';
import { ensureSupabaseIdentity, supabaseConfigured } from '../lib/supabase.js';

const apply = process.argv.includes('--apply');

const main = async () => {
  if (!supabaseConfigured()) {
    console.error('Supabase is not configured (SUPABASE_URL / SUPABASE_ANON_KEY missing) — nothing to do.');
    process.exitCode = 1;
    return;
  }

  const users = await prisma.user.findMany({
    where: { supabaseUserId: null },
    select: { id: true, email: true, emailCiphertext: true, supabaseUserId: true, disabled: true },
    orderBy: { id: 'asc' },
  });

  console.log(`${users.length} account(s) without a Supabase identity.`);
  if (!users.length) return;

  if (!apply) {
    for (const user of users) console.log(`- would link user ${user.id}${user.disabled ? ' (disabled)' : ''}`);
    console.log('Dry run — re-run with --apply to link/create identities.');
    return;
  }

  let linked = 0;
  let failed = 0;
  for (const user of users) {
    const authUser = await ensureSupabaseIdentity(prisma, user, null);
    if (authUser?.id) {
      linked += 1;
      console.log(`- linked ${user.id} -> ${authUser.id}`);
    } else {
      failed += 1;
      console.warn(`- FAILED ${user.id} (see the [auth] warning above for the reason)`);
    }
  }
  console.log(`Done: ${linked} linked, ${failed} failed.`);
};

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
