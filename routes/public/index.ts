import type { Router } from 'express';

const express = require('express');
const profileRoutes = require('./profile');
const contactRoutes = require('./contact');
const skillsRoutes = require('./skills');
const projectsRoutes = require('./projects');
const contributionsRoutes = require('./contributions');
const postsRoutes = require('./posts');
const tagsRoutes = require('./tags');
const experiencesRoutes = require('./experiences');
const interestsRoutes = require('./interests');

const router: Router = express.Router();

router.use(require('./media'));
router.use(profileRoutes);
router.use(contactRoutes);
router.use(require('./visits'));
router.use(skillsRoutes);
router.use(projectsRoutes);
router.use(contributionsRoutes);
router.use(postsRoutes);
router.use(require('./comments'));
router.use(tagsRoutes);
router.use(experiencesRoutes);
router.use(interestsRoutes);

module.exports = router;
