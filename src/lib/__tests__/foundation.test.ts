import { describe, expect, it } from 'vitest';
import { countryCode, normalisePhone } from '../places';
import { autoMap, matchKey, parseProspects, websiteOf } from '../prospect-import';
import { can, canGrantRole } from '../roles';
import { decryptText, encryptText } from '../server/secretbox';
import { hashPassword, passwordProblem, verifyPassword } from '../server/passwords';
import { networkOf } from '../server/ops';
import { base32Encode, totp, totpStep } from '../server/totp';
import { email, sameOrigin, uuid } from '../validate';

describe('phones', () => {
  it.each([
    ['(713) 555-0142', 'US', '+17135550142'],
    ['1-713-555-0142 ext. 12', 'US', '+17135550142'],
    ['416.555.0142', 'CA', '+14165550142'],
    ['0300 1234567', 'PK', '+923001234567'],
    ['042-35761999', 'PK', '+924235761999'],
    ['020 7946 0958', 'GB', '+442079460958'],
    ['050 123 4567', 'AE', '+971501234567'],
    ['0501234567', 'SA', '+966501234567'],
    ['+92 300 1234567', 'US', '+923001234567'],
    ['0092 300 1234567', 'US', '+923001234567'],
  ] as const)('reads %s in %s', (raw, country, expected) => expect(normalisePhone(raw, country)).toBe(expected));

  it.each(['555-0142', '123-456-7890', 'call us', '', '12'])('rejects %s in the US', (raw) => expect(normalisePhone(raw, 'US')).toBeNull());

  it('knows country names and codes', () => {
    expect(countryCode('usa')).toBe('US');
    expect(countryCode('Pakistan')).toBe('PK');
    expect(countryCode('UK')).toBe('GB');
    expect(countryCode('Narnia')).toBeNull();
  });
});

describe('websites and names', () => {
  it('finds the domain that identifies a business', () => {
    expect(websiteOf('WWW.Example.com/contact#top')).toEqual({ website: 'https://www.example.com/contact', domain: 'example.com' });
    expect(websiteOf('https://facebook.com/joes').domain).toBeNull();
    expect(websiteOf('joes.business.site').domain).toBeNull();
  });
  it.each(['n/a', 'javascript:alert(1)', 'ftp://example.com', 'https://user:pw@example.com', 'http://127.0.0.1', 'localhost'])('rejects %s', (raw) => expect(websiteOf(raw).website).toBeNull());
  it('ignores punctuation, accents and company endings', () => {
    expect(matchKey("Joe's Handyman, LLC")).toBe(matchKey('JOES HANDYMAN'));
    expect(matchKey('Café Zoë')).toBe('cafe zoe');
    expect(matchKey('لاہور فارمیسی')).not.toBe('');
  });
});

describe('prospect CSV', () => {
  it('matches common column names', () => expect(autoMap(['Company Name', 'URL', 'Phone Number', 'State'])).toEqual({ name: 0, website: 1, phone: 2, region: 3 }));

  it('keeps good rows, explains the rest and never keeps Google Maps rows', () => {
    const f = parseProspects('name,phone,website,city,country,google_maps_url\nAcme,713-555-0142,acme.com,Houston,,\nBad,12,,Houston,,\n,713-555-0143,,,,\nOnly name,,,,,\nMaps,713-555-0144,,Houston,,https://maps.google.com/?cid=1\nLahore Labs,0300 1234567,,Lahore,Pakistan,', 'US');
    expect(f.rows.map((r) => [r.line, r.name, r.phone_e164, r.country])).toEqual([
      [2, 'Acme', '+17135550142', 'US'],
      [3, 'Bad', null, 'US'],
      [7, 'Lahore Labs', '+923001234567', 'PK'],
    ]);
    expect(f.skipped.map((s) => s.line)).toEqual([4, 5, 6]);
    expect(f.warnings).toHaveLength(1);
  });

  it('refuses mappings that do not fit the file', () => {
    for (const bad of [{ name: 9 }, { name: -1 }, { nope: 0 }, [], 'x']) expect(parseProspects('a\nb', 'US', bad).error).toBeTruthy();
    expect(parseProspects('a,b\nx,Houston', 'US', { name: 0, city: 1 }).rows).toHaveLength(1);
  });
});

describe('roles', () => {
  it('limits what each role can do', () => {
    expect(can('viewer', 'prospects.read')).toBe(true);
    expect(can('viewer', 'prospects.write')).toBe(false);
    expect(can('member', 'prospects.write')).toBe(true);
    expect(can('member', 'prospects.delete')).toBe(false);
    expect(can('admin', 'team.manage')).toBe(true);
  });
  it('never grants owner, and admins cannot make admins', () => {
    expect(canGrantRole('owner', 'owner')).toBe(false);
    expect(canGrantRole('owner', 'admin')).toBe(true);
    expect(canGrantRole('admin', 'admin')).toBe(false);
    expect(canGrantRole('member', 'viewer')).toBe(false);
  });
});

describe('sign-in parts', () => {
  it('hashes and checks passwords', async () => {
    const stored = await hashPassword('correct horse battery', 10);
    expect(await verifyPassword('correct horse battery', stored)).toBe(true);
    expect(await verifyPassword('wrong', stored)).toBe(false);
    expect(passwordProblem('short')).toBeTruthy();
  });
  it('encrypts secrets and rejects tampering', () => {
    const key = Buffer.alloc(32, 7).toString('base64');
    const sealed = encryptText('secret', key);
    expect(decryptText(sealed, key)).toBe('secret');
    expect(decryptText(sealed, Buffer.alloc(32, 8).toString('base64'))).toBeNull();
  });
  it('counts one IPv6 connection as one network', () => {
    expect(networkOf('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(networkOf('2001:db8:1:2:ffff:1:2:3')).toBe('2001:db8:1:2::/64');
    expect(networkOf('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(networkOf('::1')).toBe('0:0:0:0::/64');
    expect(networkOf('::ffff:203.0.113.9')).toBe('203.0.113.9');
    expect(networkOf('203.0.113.9')).toBe('203.0.113.9');
    expect(networkOf('unknown')).toBe('unknown');
  });
  it('matches the RFC 6238 test code', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    expect(totp(secret, 59_000, 8)).toBe('94287082');
    expect(totpStep(secret, totp(secret, 59_000), 59_000)).toBe(1);
    expect(totpStep(secret, '000000', 59_000)).toBeNull();
  });
  it('checks emails, ids and request origins', () => {
    expect(email(' Sana@Shop.PK ')).toBe('sana@shop.pk');
    expect(uuid('1; drop table')).toBeNull();
    expect(sameOrigin('https://a.com', 'a.com')).toBe(true);
    expect(sameOrigin('https://evil.com', 'a.com')).toBe(false);
    expect(sameOrigin(null, 'a.com')).toBe(false);
  });
});
