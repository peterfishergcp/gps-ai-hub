import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { clearAuthCache, resolveAccessToken, resolveDefaultProjectId, resolveIdentityToken } from '../src/auth.mjs';

describe('Keyless Cloud Run Metadata Auth (src/auth.mjs)', () => {
  beforeEach(() => {
    clearAuthCache();
    delete process.env.K_SERVICE;
    delete process.env.DEFAULT_PROJECT_ID;
    delete process.env.GOOGLE_CLOUD_PROJECT;
    delete process.env.GOOGLE_OAUTH_ACCESS_TOKEN;
  });

  it('fetches token from Metadata Server and caches in memory', async () => {
    let calls = 0;
    const fakeMetadata = async (pathname) => {
      calls++;
      assert.equal(pathname, '/computeMetadata/v1/instance/service-accounts/default/token');
      return {
        status: 200,
        body: JSON.stringify({ access_token: 'mock-metadata-access-token-1234567890', expires_in: 1800 }),
      };
    };

    const first = await resolveAccessToken({ metadataFetcher: fakeMetadata });
    assert.equal(first.source, 'cloud-run-metadata');
    assert.equal(first.token, 'mock-metadata-access-token-1234567890');
    assert.equal(calls, 1);

    const second = await resolveAccessToken({ metadataFetcher: fakeMetadata });
    assert.equal(second.token, first.token);
    assert.equal(calls, 1, 'Expected cached token reuse');

    const forced = await resolveAccessToken({ forceRefresh: true, metadataFetcher: fakeMetadata });
    assert.equal(forced.source, 'cloud-run-metadata');
    assert.equal(calls, 2, 'Expected refresh on forceRefresh=true');
  });

  it('fails closed on Cloud Run (K_SERVICE set) when Metadata Server fails', async () => {
    process.env.K_SERVICE = 'admin-dashboards';
    process.env.GOOGLE_OAUTH_ACCESS_TOKEN = 'mock-should-not-use-env-on-cloudrun-12345';
    const failingMetadata = async () => {
      throw new Error('Metadata unreachable');
    };
    const res = await resolveAccessToken({ metadataFetcher: failingMetadata });
    assert.equal(res, null);
  });

  it('resolves default project ID from env var or Metadata Server', async () => {
    process.env.DEFAULT_PROJECT_ID = 'sample-gov-proj-01';
    const fromEnv = await resolveDefaultProjectId();
    assert.equal(fromEnv, 'sample-gov-proj-01');

    delete process.env.DEFAULT_PROJECT_ID;
    clearAuthCache();
    const fromMeta = await resolveDefaultProjectId({
      metadataFetcher: async (pathname) => {
        assert.equal(pathname, '/computeMetadata/v1/project/project-id');
        return { status: 200, body: 'meta-project-id-02' };
      },
    });
    assert.equal(fromMeta, 'meta-project-id-02');
  });

  it('fetches Cloud Run OIDC identity token for an https:// audience and fails closed on invalid input', async () => {
    const mockJwt = 'eyJhbGciOiJSUzI1NiJ9.eyJhdWQiOiJodHRwczovL2FneS1zcGVuZC1jYXAtYWJjLXVjLmEucnVuLmFwcCJ9.sig123';
    const jwt = await resolveIdentityToken('https://agy-spend-cap-abc-uc.a.run.app', {
      metadataFetcher: async (pathname) => {
        assert.match(pathname, /^\/computeMetadata\/v1\/instance\/service-accounts\/default\/identity\?audience=https%3A%2F%2Fagy-spend-cap-abc-uc\.a\.run\.app&format=full$/);
        return { status: 200, body: mockJwt };
      },
    });
    assert.equal(jwt, mockJwt);

    await assert.rejects(() => resolveIdentityToken('http://insecure.run.app'), /https:\/\//);
    await assert.rejects(
      () =>
        resolveIdentityToken('https://agy-spend-cap-abc-uc.a.run.app', {
          metadataFetcher: async () => ({ status: 200, body: 'not-a-jwt' }),
        }),
      /malformed OIDC token/
    );
  });
});
