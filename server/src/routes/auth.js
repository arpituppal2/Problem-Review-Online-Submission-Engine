import express from 'express';

import teamAccess from './auth/teamAccess.js';
import registration from './auth/registration.js';
import login from './auth/login.js';
import account from './auth/account.js';
import passwordReset from './auth/passwordReset.js';
import ownerAccountRecovery from './auth/ownerAccountRecovery.js';
import emailCorrection from './auth/emailCorrection.js';
import passkeys from './auth/passkeys.js';

const router = express.Router();

router.use(teamAccess);
router.use(registration);
router.use(login);
router.use(account);
router.use(passwordReset);
router.use(ownerAccountRecovery);
router.use(emailCorrection);
router.use(passkeys);

export { emailAllowedForOrganization } from './auth/shared.js';
export default router;
