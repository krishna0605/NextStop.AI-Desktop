import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildGatewayApp } from '../src/app.js';
import { Store } from '../src/lib/store.js';

describe('gateway auth routes', () => {
  beforeEach(() => {
    process.env.AI_GATEWAY_JWT_SECRET = 'test-secret';
    process.env.OPENAI_API_KEY = 'test-openai-key';
  });

  afterEach(() => {
    delete process.env.AI_GATEWAY_JWT_SECRET;
    delete process.env.OPENAI_API_KEY;
  });

  it('registers a desktop device session', async () => {
    const store = new Store({ persist: false });
    const app = buildGatewayApp({ store, logger: false });

    const deviceId = crypto.randomUUID();
    const response = await app.inject({
      method: 'POST',
      url: '/v1/device/register',
      payload: {
        device_id: deviceId,
        app_version: '1.0.0',
        platform: 'windows',
      },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.access_token).toEqual(expect.any(String));
    expect(body.refresh_token).toEqual(expect.any(String));
    expect(body.expires_in).toBeGreaterThan(0);
    expect(store.getDevice(deviceId)?.platform).toBe('windows');

    await app.close();
  });

  it('rejects an invalid refresh token', async () => {
    const store = new Store({ persist: false });
    const app = buildGatewayApp({ store, logger: false });

    const response = await app.inject({
      method: 'POST',
      url: '/v1/device/refresh',
      payload: {
        refresh_token: 'this-token-should-not-exist-1234567890',
      },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({
      error_code: 'auth_invalid',
      retryable: true,
    });

    await app.close();
  });
});
