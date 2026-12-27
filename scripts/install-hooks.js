// Runs on "npm install": activates the hooks in .githooks for this repository.
import { spawnSync } from 'node:child_process';

if (!process.env.CI) spawnSync('git', ['config', 'core.hooksPath', '.githooks'], { stdio: 'inherit' });
