import { describe, expect, it } from 'vitest';
import { APP_PERMISSIONS, appManifest, manifestPage } from '../scripts/lib/app.mjs';

describe('GitHub App manifest', () => {
  it('asks for the pipeline permissions and never workflows', () => {
    const manifest = appManifest({ repo: 'o/r', name: 'r agents' });
    expect(manifest.default_permissions).toEqual(APP_PERMISSIONS);
    expect(manifest.default_permissions.workflows).toBeUndefined();
    expect(manifest).toMatchObject({ public: false, hook_attributes: { active: false }, redirect_url: 'https://github.com/o/r' });
  });

  it('posts to the organization page for an organization', () => {
    const page = manifestPage({ manifest: appManifest({ repo: 'acme/r', name: 'x' }), org: 'acme' });
    expect(page).toContain('action="https://github.com/organizations/acme/settings/apps/new"');
  });

  it('escapes the manifest inside the form', () => {
    const page = manifestPage({ manifest: appManifest({ repo: 'o/r', name: 'a "b" <c>' }), org: null });
    const value = /name="manifest" value="([^"]*)"/.exec(page)[1];
    const decoded = value.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    expect(JSON.parse(decoded).name).toBe('a "b" <c>');
    expect(page).not.toContain('<c>');
  });
});
