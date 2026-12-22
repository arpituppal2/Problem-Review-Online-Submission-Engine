import express from 'express';

import content from './discussions/content.js';
import conversations from './discussions/conversations.js';
import teamChat from './discussions/teamChat.js';
import editing from './discussions/editing.js';

const router = express.Router();

router.use(content);
router.use(conversations);
router.use(teamChat);
router.use(editing);

export default router;
