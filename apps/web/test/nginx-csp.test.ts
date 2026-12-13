import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const defaultConfPath = path.resolve(
  import.meta.dirname,
  '../../../infra/nginx/conf.d/default.conf',
);
const conf = fs.readFileSync(defaultConfPath, 'utf8');

describe('P0-5: Nginx CSP, HSTS on :80, and Upgrade header hygiene', () => {
  it('allows Razorpay Checkout and MinIO origin in CSP without unsafe-eval or wildcard *', () => {
    const cspMatch = conf.match(/add_header Content-Security-Policy "([^"]+)"/);
    assert.ok(cspMatch, 'CSP header must be present in default.conf');
    const csp = cspMatch[1];

    assert.equal(csp.includes("'unsafe-eval'"), false, 'CSP must not allow unsafe-eval');
    assert.equal(/\s\*\s|\s\*;|connect-src[^;]*\*/.test(csp), false, 'CSP must not contain open *');

    assert.ok(csp.includes('https://checkout.razorpay.com'), 'CSP must allow checkout.razorpay.com');
    assert.ok(csp.includes('https://cdn.razorpay.com'), 'CSP must allow cdn.razorpay.com');
    assert.ok(csp.includes('https://api.razorpay.com'), 'CSP must allow api.razorpay.com');
    assert.ok(csp.includes('https://lumberjack.razorpay.com'), 'CSP must allow lumberjack.razorpay.com');
    assert.ok(csp.includes('http://localhost:9000'), 'CSP must allow default MINIO_PUBLIC_URL origin');
  });

  it('does not send HSTS on cleartext port 80', () => {
    assert.match(conf, /listen 80;/);
    const activeLines = conf
      .split('\n')
      .filter((line) => !line.trim().startsWith('#'))
      .join('\n');
    assert.equal(
      activeLines.includes('Strict-Transport-Security'),
      false,
      'Cleartext :80 server block must not send Strict-Transport-Security',
    );
  });

  it('keeps Connection upgrade scoped to /socket.io/ and not ordinary document location /', () => {
    const rootLocMatch = conf.match(/location\s+\/\s*\{[\s\S]*?\n\s*\}/);
    assert.ok(rootLocMatch, 'location / block must exist');
    assert.equal(
      /Connection\s+['"]?upgrade['"]?/i.test(rootLocMatch[0]),
      false,
      'location / must not force Connection: upgrade',
    );

    const wsLocMatch = conf.match(/location\s+\/socket\.io\/\s*\{[\s\S]*?\n\s*\}/);
    assert.ok(wsLocMatch, 'location /socket.io/ block must exist');
    assert.match(wsLocMatch[0], /Connection\s+"upgrade"/);
  });
});
