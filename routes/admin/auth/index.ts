import type { Router } from 'express';

const express = require('express');
const profileRoutes = require('./profile');
const sessionRoutes = require('./session');

const router: Router = express.Router();

router.use(sessionRoutes);
router.use(profileRoutes);
router.use(require('./two-factor'));

module.exports = router;
