import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { Store } from '../lib/store.js';
import {
  accessTokenTtlSeconds,
  createRefreshToken,
  hashRefreshToken,
  issueAccessToken,
  refreshTokenTtlSeconds,
} from '../lib/tokens.js';

const registerSchema = z.object({
  device_id: z.string().uuid(),
  app_version: z.string().min(1),
  platform: z.string().min(1),
});

const refreshSchema = z.object({
  refresh_token: z.string().min(20),
});

export function registerAuthRoutes(app: FastifyInstance, store: Store) {
  app.post('/v1/device/register', async (request, reply) => {
    const parsed = registerSchema.safeParse(request.body);
    if (!parsed.success) {
      store.incrementMetric('auth_invalid_requests');
      return reply.code(400).send({
        error_code: 'invalid_request',
        user_message: 'The registration request is missing required fields.',
        retryable: false,
        correlation_id: request.id,
      });
    }

    const { device_id, app_version, platform } = parsed.data;
    const refreshToken = createRefreshToken();
    const refreshTokenHash = hashRefreshToken(refreshToken);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + refreshTokenTtlSeconds() * 1000).toISOString();

    store.upsertDevice({
      deviceId: device_id,
      platform,
      appVersion: app_version,
      refreshTokenHash,
      refreshTokenExpiresAt: expiresAt,
      refreshTokenIssuedAt: now.toISOString(),
      lastSeenAt: now.toISOString(),
    });
    store.incrementMetric('auth_register_success');
    store.recordAuditEvent('device_registered', 'Device session registered', {
      deviceId: device_id,
      platform,
      appVersion: app_version,
    });

    return reply.send({
      access_token: issueAccessToken(device_id, app_version, platform),
      refresh_token: refreshToken,
      expires_in: accessTokenTtlSeconds(),
    });
  });

  app.post('/v1/device/refresh', async (request, reply) => {
    const parsed = refreshSchema.safeParse(request.body);
    if (!parsed.success) {
      store.incrementMetric('auth_invalid_requests');
      return reply.code(400).send({
        error_code: 'invalid_request',
        user_message: 'The session refresh request is invalid.',
        retryable: false,
        correlation_id: request.id,
      });
    }

    const refreshToken = parsed.data.refresh_token;
    const tokenHash = hashRefreshToken(refreshToken);
    const now = new Date();

    const matched = store.findDeviceByRefreshTokenHash(tokenHash);

    if (!matched) {
      store.incrementMetric('auth_refresh_invalid');
      store.recordAuditEvent('auth_refresh_denied', 'Refresh token was rejected', {
        reason: 'invalid_refresh_token',
      });
      return reply.code(401).send({
        error_code: 'auth_invalid',
        user_message: 'Your AI gateway session is invalid. Please reconnect the desktop app.',
        retryable: true,
        correlation_id: request.id,
      });
    }

    if (new Date(matched.refreshTokenExpiresAt).getTime() <= now.getTime()) {
      store.incrementMetric('auth_refresh_expired');
      store.recordAuditEvent('auth_refresh_denied', 'Refresh token expired', {
        deviceId: matched.deviceId,
      });
      return reply.code(401).send({
        error_code: 'auth_expired',
        user_message: 'Your AI gateway session expired. Please reconnect the desktop app.',
        retryable: true,
        correlation_id: request.id,
      });
    }

    const rotatedRefreshToken = createRefreshToken();
    store.upsertDevice({
      ...matched,
      refreshTokenHash: hashRefreshToken(rotatedRefreshToken),
      refreshTokenIssuedAt: now.toISOString(),
      refreshTokenExpiresAt: new Date(now.getTime() + refreshTokenTtlSeconds() * 1000).toISOString(),
      lastSeenAt: now.toISOString(),
    });
    store.incrementMetric('auth_refresh_success');

    return reply.send({
      access_token: issueAccessToken(matched.deviceId, matched.appVersion, matched.platform),
      refresh_token: rotatedRefreshToken,
      expires_in: accessTokenTtlSeconds(),
    });
  });
}
