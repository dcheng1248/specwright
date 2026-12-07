// The GitHub App the pipeline acts as, described as an App manifest so GitHub can create it in one click.
// https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest

/** Permissions the pipeline needs. Never `workflows`: without it, agents cannot change CI. */
export const APP_PERMISSIONS = {
  actions: 'write',
  statuses: 'write',
  contents: 'write',
  issues: 'write',
  pull_requests: 'write',
};

export function appManifest({ repo, name }) {
  const url = `https://github.com/${repo}`;
  return {
    name,
    url,
    hook_attributes: { url, active: false },
    redirect_url: url,
    public: false,
    default_permissions: APP_PERMISSIONS,
    default_events: [],
  };
}

const escapeHtml = (text) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A page that posts the manifest to GitHub. `org` is the owner when it is an organization, else null. */
export function manifestPage({ manifest, org }) {
  const action = org ? `https://github.com/organizations/${org}/settings/apps/new` : 'https://github.com/settings/apps/new';
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Create the pipeline's GitHub App</title></head>
<body style="font-family: system-ui, sans-serif; max-width: 40rem; margin: 3rem auto; line-height: 1.5">
<h1>Create the pipeline's GitHub App</h1>
<p>The button opens GitHub with the App's name and permissions filled in: Actions, Commit statuses, Contents, Issues and Pull requests, all read and write. It has no Workflows permission and no webhook.</p>
<p>After you create it, GitHub sends you to the repo page with <code>?code=…</code> in the address bar. Copy that code back to Claude Code within an hour.</p>
<form action="${escapeHtml(action)}" method="post">
<input type="hidden" name="manifest" value="${escapeHtml(JSON.stringify(manifest))}">
<button type="submit" style="font-size: 1.1rem; padding: .6rem 1.2rem">Create on GitHub</button>
</form>
</body>
</html>
`;
}
