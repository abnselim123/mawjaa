import { describe, expect, it } from 'vitest';
import { validateEnv } from '../../src/config/env.js';

describe('production environment validation', () => {
  it('requires HTTPS for production verification and reset links', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        JWT_SECRET: 'a-production-secret-with-at-least-32-characters',
        API_BASE_URL: 'http://api.example.test',
      }),
    ).toThrow(/API_BASE_URL must use HTTPS/);

    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        JWT_SECRET: 'a-production-secret-with-at-least-32-characters',
        API_BASE_URL: 'https://api.example.test',
      }),
    ).not.toThrow();
  });
});
