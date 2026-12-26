import { describe, expect, it } from 'vitest';
import { dueOn, formatMoney, planWorks, shownStatus, toMinor } from '@/lib/plans';
import { can, ROLES } from '@/lib/roles';
import { date } from '@/lib/validate';

describe('billing', () => {
  it('reads typed amounts exactly, or not at all', () => {
    expect(['79', '79.5', '79.50', ' 0.29 ', '1.15'].map(toMinor)).toEqual([7900, 7950, 7950, 29, 115]);
    for (const bad of ['', '-5', '1,000', '1.234', '1e3', 'abc', '123456789']) expect(toMinor(bad)).toBeNull();
  });
  it('writes amounts without hiding paisa or the minus', () => {
    expect([formatMoney(7950, 'USD'), formatMoney(-7950, 'USD'), formatMoney(799900, 'PKR'), formatMoney(799950, 'PKR')]).toEqual(['$79.50', '-$79.50', 'PKR 7,999', 'PKR 7,999.50']);
  });
  it('uses the due day of the invoice, or 14 days', () => {
    expect(dueOn({ due_on: '2027-01-05', created_at: '2027-01-01T10:00:00Z' })).toBe('2027-01-05');
    expect(dueOn({ due_on: null, created_at: '2027-01-01T10:00:00Z' })).toBe('2027-01-15');
  });
  it('lets new work start only while a plan runs', () => {
    expect((['pilot', 'pending', 'trial', 'active', 'grace', 'expired', 'past_due', 'suspended', 'cancelled'] as const).filter(planWorks)).toEqual(['pilot', 'trial', 'active', 'grace']);
  });
  it('lets only the owner end a subscription', () => expect(ROLES.filter((r) => can(r, 'billing.manage'))).toEqual(['owner']));
  it('shows expiring and ending from the dates', () => {
    const sub = { moved: true, ending: false, paid_until: '2027-01-20' };
    expect(shownStatus('active', sub, '2027-01-12')).toBe('active');
    expect(shownStatus('active', sub, '2027-01-13')).toBe('expiring');
    expect(shownStatus('active', { ...sub, ending: true }, '2027-01-01')).toBe('ending');
    expect(shownStatus('suspended', { ...sub, ending: true }, '2027-01-19')).toBe('suspended');
    expect(shownStatus('active', null, '2027-01-19')).toBe('active');
  });
  it('takes real days only', () => expect(['2027-02-28', '2027-02-30', '27-02-28', 5].map(date)).toEqual(['2027-02-28', null, null, null]));
});
