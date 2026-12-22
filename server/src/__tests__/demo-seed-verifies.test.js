// The demo seed's documented login must be able to sign in. Login refuses an
// unverified mailbox (EMAIL_VERIFICATION_REQUIRED) and local dev has no mail to
// confirm it, so the seed has to mark the demo director verified on create and
// repair an account seeded before that. Checked on the script source: running
// it writes to the database.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../scripts/seed-demo.js', import.meta.url), 'utf8');

describe('demo seed verifies the demo director', () => {
  it('sets emailVerifiedAt when creating the demo director', () => {
    const create = source.slice(source.indexOf('prisma.user.create({'));
    const data = create.slice(0, create.indexOf('});'));
    expect(data).toContain('emailVerifiedAt: new Date(),');
  });

  it('repairs an unverified demo director on a re-seed', () => {
    const update = source.slice(source.indexOf('prisma.user.update({', source.indexOf('prisma.user.create({')));
    expect(update.slice(0, update.indexOf('});'))).toContain(
      '...(user.emailVerifiedAt ? {} : { emailVerifiedAt: new Date() }),'
    );
  });
});
