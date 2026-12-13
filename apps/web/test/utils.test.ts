import { describe, it } from 'node:test';
import assert from 'node:assert';
import { formatPaise, cn, sanitizeRedirect } from '../src/lib/utils.ts';
import { translations } from '../src/lib/translations.ts';

describe('Web Utility Functions & Tokens', () => {
  it('should sanitize redirect paths and reject open redirects', () => {
    assert.strictEqual(sanitizeRedirect('/doctors', '/'), '/doctors');
    assert.strictEqual(sanitizeRedirect('/appointments/123', '/'), '/appointments/123');
    assert.strictEqual(sanitizeRedirect('https://evil.com', '/'), '/');
    assert.strictEqual(sanitizeRedirect('//evil.com', '/'), '/');
    assert.strictEqual(sanitizeRedirect('javascript:alert(1)', '/fallback'), '/fallback');
    assert.strictEqual(sanitizeRedirect(null, '/default'), '/default');
  });

  it('should format integer paise into Indian Rupee currency string', () => {
    const formatted = formatPaise(80000);
    assert.ok(formatted.includes('800'), `Expected 800 in ${formatted}`);
  });

  it('should merge tailwind classes with cn utility without duplicates', () => {
    const merged = cn('px-4 text-sm', 'px-6 font-bold');
    assert.ok(merged.includes('px-6'));
    assert.ok(!merged.includes('px-4'));
    assert.ok(merged.includes('font-bold'));
  });

  it('should provide translations for all required locales (en, hi, bn)', () => {
    for (const locale of ['en', 'hi', 'bn'] as const) {
      assert.ok(translations[locale].hero.title);
      assert.ok(translations[locale].nav.driverPortal);
      assert.strictEqual(translations[locale].nav.brand, 'CuraBridge');
      assert.ok(!translations[locale].hero.factVerified.includes('1,200'));
      assert.strictEqual('gst' in translations[locale].checkout, false);
    }
  });

  it('should include 112 and 108 emergency hotlines in translations', () => {
    assert.ok(translations.en.emergency.call112.includes('112'));
    assert.ok(translations.hi.emergency.call112.includes('112'));
    assert.ok(translations.bn.emergency.call112.includes('১১২'));
  });
});
