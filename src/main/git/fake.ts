// GitHub et GitLab simulés, pour le développement (NUCLEUS_INTEGRATIONS=fake) et les tests de bout en bout :
// aucun accès réseau. Un jeton qui contient « refuse » est refusé (401) ; une adresse qui contient
// « injoignable » ne répond pas ; un dépôt déjà créé (ou nommé « existe-deja ») ne peut pas l'être à nouveau.
import type { HttpFetch } from '../integrations/http';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export const FAKE_GITHUB_LOGIN = 'compte-github-simule';
export const FAKE_GITLAB_LOGIN = 'compte-gitlab-simule';

export function createFakeGitHostFetch(): HttpFetch {
  const created = new Set<string>();
  return async (input, init) => {
    await new Promise((resolve) => setTimeout(resolve, 120));
    const url = new URL(input);
    if (url.host.includes('injoignable')) throw new TypeError('fetch failed');
    const headers = new Headers(init.headers);
    const token = headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? headers.get('private-token');
    if (!token || /refuse/i.test(token)) return json({ message: 'Bad credentials' }, 401);
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    const name = String(body.name ?? '');
    const taken = (key: string) => created.has(key) || name === 'existe-deja';

    if (url.host === 'api.github.com') {
      if (url.pathname === '/user') {
        return json({
          login: FAKE_GITHUB_LOGIN,
          name: 'Compte GitHub simulé',
          html_url: `https://github.com/${FAKE_GITHUB_LOGIN}`,
        });
      }
      if (url.pathname === '/user/repos' && init.method === 'POST') {
        const key = `github/${name.toLowerCase()}`;
        if (taken(key)) {
          return json(
            {
              message: 'Repository creation failed.',
              errors: [
                {
                  resource: 'Repository',
                  code: 'custom',
                  field: 'name',
                  message: 'name already exists on this account',
                },
              ],
            },
            422,
          );
        }
        created.add(key);
        const fullName = `${FAKE_GITHUB_LOGIN}/${name}`;
        return json(
          {
            full_name: fullName,
            private: body.private === true,
            html_url: `https://github.com/${fullName}`,
            clone_url: `https://github.com/${fullName}.git`,
          },
          201,
        );
      }
    }

    if (url.pathname.endsWith('/api/v4/user')) {
      return json({
        username: FAKE_GITLAB_LOGIN,
        name: 'Compte GitLab simulé',
        web_url: `${url.origin}/${FAKE_GITLAB_LOGIN}`,
      });
    }
    if (url.pathname.endsWith('/api/v4/projects') && init.method === 'POST') {
      const key = `gitlab/${url.host}/${name.toLowerCase()}`;
      if (taken(key)) {
        return json({ message: { name: ['has already been taken'], path: ['has already been taken'] } }, 400);
      }
      created.add(key);
      const site = url.origin + url.pathname.replace(/\/api\/v4\/projects$/, '');
      const path = `${FAKE_GITLAB_LOGIN}/${name}`;
      return json(
        {
          path_with_namespace: path,
          visibility: body.visibility,
          web_url: `${site}/${path}`,
          http_url_to_repo: `${site}/${path}.git`,
        },
        201,
      );
    }
    return json({ message: 'Not Found' }, 404);
  };
}
