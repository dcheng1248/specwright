// Loads the config values workflows need into $GITHUB_ENV as CONFIG_* variables,
// so later steps can use them as $CONFIG_VERIFY or ${{ env.CONFIG_MODEL_PLANNER }}.
import { appendFileSync } from 'node:fs';
import { configEnv, loadConfig } from './lib/config.mjs';

appendFileSync(process.env.GITHUB_ENV, configEnv(loadConfig()));
