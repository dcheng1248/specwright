import { readFileSync } from 'node:fs';
import { parseConfig } from '../payload/.agent/scripts/lib/config.mjs';

/** The sample config in test/fixtures/config.yml, normalized. */
export const sampleConfig = () => parseConfig(readFileSync('test/fixtures/config.yml', 'utf8'));
