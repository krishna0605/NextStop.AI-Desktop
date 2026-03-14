import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

const ACCESS_TTL_SECONDS = 60 * 15;
const REFRESH_TTL_SECONDS = 60 * 60 * 24 * 30;

function jwtSecret(): string {
  const secret = process.env.AI_GATEWAY_JWT_SECRET?.trim();
  if (!secret) {
    throw new Error('AI_GATEWAY_JWT_SECRET is required');
  }
  return secret;
}

export function issueAccessToken(deviceId: string, appVersion: string, platform: string): string {
  return jwt.sign(
    {
      device_id: deviceId,
      app_version: appVersion,
      platform,
    },
    jwtSecret(),
    {
      algorithm: 'HS256',
      expiresIn: ACCESS_TTL_SECONDS,
      issuer: 'nextstop-ai-gateway',
      audience: 'nextstop-ai-desktop',
    },
  );
}

export function verifyAccessToken(token: string): { deviceId: string; appVersion: string; platform: string } {
  const decoded = jwt.verify(token, jwtSecret(), {
    algorithms: ['HS256'],
    issuer: 'nextstop-ai-gateway',
    audience: 'nextstop-ai-desktop',
  }) as jwt.JwtPayload;

  return {
    deviceId: String(decoded.device_id || ''),
    appVersion: String(decoded.app_version || ''),
    platform: String(decoded.platform || ''),
  };
}

export function createRefreshToken(): string {
  return crypto.randomBytes(48).toString('base64url');
}

export function hashRefreshToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function accessTokenTtlSeconds(): number {
  return ACCESS_TTL_SECONDS;
}

export function refreshTokenTtlSeconds(): number {
  return REFRESH_TTL_SECONDS;
}
