import { describe, expect, it } from 'vitest';
import { sanitizeRequestUrl } from '../../src/app.js';

describe('request log URL redaction', () => {
  it('redacts token, password, and unsubscribe secrets from logged URLs', () => {
    expect(
      sanitizeRequestUrl(
        '/api/v1/auth/reset-password?token=secret&password=hunter2&access_token=access',
      ),
    ).toBe(
      '/api/v1/auth/reset-password?token=[redacted]&password=[redacted]&access_token=[redacted]',
    );
    expect(sanitizeRequestUrl('/api/v1/alerts/unsubscribe/secret-token')).toBe(
      '/api/v1/alerts/unsubscribe/[redacted]',
    );
  });
});
