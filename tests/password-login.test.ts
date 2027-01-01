import { describe, expect, it } from 'vitest';
import {
  classifyLoginError,
  employeeBlockedOnThisDevice,
  isPhoneDevice,
  signInPasswordOnly,
  type DeviceSignals,
} from '../src/backend';
import createLoginsSql from '../supabase/create-real-logins.sql?raw';

// Fake auth: owner password = 'owner-pass', employee = 'staff-pass'.
const attempt = (calls: string[], opts: { employeeBanned?: boolean; network?: boolean } = {}) =>
  async (account: string, password: string) => {
    calls.push(account);
    if (opts.network) throw new Error('Failed to fetch');
    if (account === 'owner' && password === 'owner-pass') return { role: 'owner' };
    if (account === 'employee' && password === 'staff-pass') {
      if (opts.employeeBanned) throw new Error('User is banned');
      return { role: 'employee' };
    }
    throw new Error('Invalid login credentials');
  };

describe('password-only login', () => {
  it('owner password opens owner side (tries owner first, stops)', async () => {
    const calls: string[] = [];
    await expect(signInPasswordOnly('owner-pass', attempt(calls)))
      .resolves.toEqual({ role: 'owner' });
    expect(calls).toEqual(['owner']);
  });

  it('employee password falls through to employee account', async () => {
    const calls: string[] = [];
    await expect(signInPasswordOnly('staff-pass', attempt(calls)))
      .resolves.toEqual({ role: 'employee' });
    expect(calls).toEqual(['owner', 'employee']);
  });

  it('wrong password: plain error, no session, both accounts tried', async () => {
    const calls: string[] = [];
    await expect(signInPasswordOnly('nope-nope', attempt(calls)))
      .rejects.toThrow('Wrong password, try again');
    expect(calls).toEqual(['owner', 'employee']);
  });

  it('employee login switched OFF (banned) gives switched-off message', async () => {
    const calls: string[] = [];
    await expect(signInPasswordOnly('staff-pass', attempt(calls, { employeeBanned: true })))
      .rejects.toThrow('Login is switched off. Ask the owner.');
  });

  it('employee profile inactive gives switched-off message', async () => {
    const inactive = async (account: string, password: string) => {
      if (account === 'employee' && password === 'staff-pass') {
        throw new Error('This login is deactivated. Ask the owner to activate it.');
      }
      throw new Error('Invalid login credentials');
    };
    await expect(signInPasswordOnly('staff-pass', inactive))
      .rejects.toThrow('Login is switched off. Ask the owner.');
  });

  it('network error is distinct and does not try the next account', async () => {
    const calls: string[] = [];
    await expect(signInPasswordOnly('owner-pass', attempt(calls, { network: true })))
      .rejects.toThrow('No connection. Check the internet and try again.');
    expect(calls).toEqual(['owner']);
  });

  it('classifies auth errors', () => {
    expect(classifyLoginError(new Error('Invalid login credentials'))).toBe('invalid');
    expect(classifyLoginError(new Error('User is banned'))).toBe('switched-off');
    expect(classifyLoginError(new Error('Email not confirmed'))).toBe('not-activated');
    expect(classifyLoginError(new Error('Failed to fetch'))).toBe('network');
    expect(classifyLoginError(new Error('Request rate limit reached'))).toBe('rate-limit');
  });

  it('create-real-logins.sql refuses identical owner/employee passwords', () => {
    const sql = createLoginsSql;
    expect(sql).toMatch(/v_owner_password\s*=\s*v_employee_password/);
    expect(sql).toMatch(/must be DIFFERENT/);
    expect(sql).toMatch(/password only/i);
  });
});

const phone: DeviceSignals = {
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
  viewportWidth: 390, coarsePointer: true, screenWidth: 390, screenHeight: 844,
};
const androidPhone: DeviceSignals = {
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36',
  viewportWidth: 412, coarsePointer: true, screenWidth: 412, screenHeight: 915,
};
const desktopSitePhone: DeviceSignals = {
  // Phone browser "desktop site" mode: desktop UA, but touch + small screen.
  userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
  viewportWidth: 980, coarsePointer: true, screenWidth: 844, screenHeight: 390,
};
const desktop: DeviceSignals = {
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
  viewportWidth: 1440, coarsePointer: false, screenWidth: 1920, screenHeight: 1080,
};
const narrowDesktopWindow: DeviceSignals = { ...desktop, viewportWidth: 500 };
const tablet: DeviceSignals = {
  userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1',
  viewportWidth: 820, coarsePointer: true, screenWidth: 820, screenHeight: 1180,
};
const androidTablet: DeviceSignals = {
  userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 Chrome/120 Safari/537.36',
  viewportWidth: 800, coarsePointer: true, screenWidth: 800, screenHeight: 1280,
};

describe('employee never opens on mobile', () => {
  it('detects phones: iPhone, Android phone, desktop-site-mode phone', () => {
    expect(isPhoneDevice(phone)).toBe(true);
    expect(isPhoneDevice(androidPhone)).toBe(true);
    expect(isPhoneDevice(desktopSitePhone)).toBe(true);
  });

  it('allows desktop, narrow desktop window, and tablets', () => {
    expect(isPhoneDevice(desktop)).toBe(false);
    expect(isPhoneDevice(narrowDesktopWindow)).toBe(false);
    expect(isPhoneDevice(tablet)).toBe(false);
    expect(isPhoneDevice(androidTablet)).toBe(false);
  });

  it('employee+phone blocked; employee+desktop, owner+phone, owner+desktop open', () => {
    expect(employeeBlockedOnThisDevice('employee', phone)).toBe(true);
    expect(employeeBlockedOnThisDevice('employee', desktop)).toBe(false);
    expect(employeeBlockedOnThisDevice('employee', tablet)).toBe(false);
    expect(employeeBlockedOnThisDevice('owner', phone)).toBe(false);
    expect(employeeBlockedOnThisDevice('owner', desktop)).toBe(false);
    expect(employeeBlockedOnThisDevice(null, phone)).toBe(false);
  });
});
