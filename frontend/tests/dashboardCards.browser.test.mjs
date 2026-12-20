import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';

const base = process.env.DASHBOARD_TEST_URL;
const executablePath = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium', '/usr/bin/google-chrome'].find(path => path && existsSync(path));
const user = { _id: '610000000000000000000002', role: 'customer', name: 'Fixture Customer',
  email: 'customer@example.test', isActive: true, otpVerified: true };
const claims = Buffer.from(JSON.stringify({ id: user._id, role: user.role, otpVerified: true, exp: Date.now() / 1000 + 3600 })).toString('base64url');
const day = 86_400_000;
const start = Date.UTC(2026, 11, 19, 10);
const iso = ms => new Date(ms).toISOString();

test('customer dashboard visibility, controls, responsive layout and expiry', { skip: !base, timeout: 90000 }, async t => {
  const browser = await chromium.launch({ executablePath });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 310 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(value => localStorage.setItem('autospf_token', value), `e30.${claims}.fixture`);
  const done = { _id: '610000000000000000000005', customerId: user._id, vehicleInfo: '2026 Acura ILX',
    serviceName: 'SPF 80 — Essential', status: 'completed', paymentStatus: 'paid', customerTrackingState: 'completed',
    customerTrackingCompletedAt: iso(start - 3600000), createdAt: iso(start - day), customerReceiptInvoiceId: 'INV-20261219-6BB32C',
    bookingReference: 'ASPF-261219-1ACE1F1F8D' };
  const rejected = { _id: '610000000000000000000006', customerId: user._id, vehicleInfo: done.vehicleInfo,
    serviceName: done.serviceName, createdAt: iso(start - day * 4), status: 'rejected', customerTrackingState: 'cancelled',
    bookingReference: 'ASPF-261215-17DE63A68D', rejectedAt: iso(start - day * 3), rejectionReason: 'Wrong transaction' };
  const rejection = { id: rejected._id, event: rejected.rejectedAt, firstViewedAt: null, hidden: false };
  const completion = { id: done._id, event: done.customerTrackingCompletedAt, hidden: false };
  let rows = [rejected, done], views = 0, dismissals = 0, fail = false, serverTime = iso(start);
  // An outstanding poll from a previous document must never consume the next
  // document's handshake or its orderUpdated event.
  const sessions = new Map();
  await page.route('**/*', async route => {
    const request = route.request();
    const { pathname, origin, searchParams } = new URL(request.url());
    const ok = data => route.fulfill({ json: { success: true, data } });
    if (pathname === '/socket.io/') {
      const send = body => route.fulfill({ body, contentType: 'text/plain' });
      if (!searchParams.has('sid')) {
        const sid = 'fixture-' + sessions.size;
        sessions.set(sid, []);
        return send('0' + JSON.stringify({ sid, upgrades: [], pingInterval: 25000, pingTimeout: 20000 }));
      }
      const packets = sessions.get(searchParams.get('sid'));
      if (request.method() === 'POST') {
        if (request.postData()?.startsWith('40')) packets.push('40{"sid":"fixture"}');
        return send('ok');
      }
      await new Promise(resolve => setTimeout(resolve, 150));
      return send(packets.shift() || '6');
    }
    if (pathname === '/api/auth/me') return ok(user);
    if (pathname === '/api/customers/me') return ok({ garageOnboardingSeen: true });
    if (pathname === '/api/bookings' && request.method() === 'GET') {
      return route.fulfill({ json: { success: true, data: rows, dashboardCards: { rejection, completion, serverTime } } });
    }
    if (pathname.endsWith('/dashboard-card')) {
      const { kind, action, event } = request.postDataJSON();
      const card = kind === 'rejection' ? rejection : completion;
      assert.equal(event, card.event);
      assert.ok(pathname.endsWith('/' + card.id + '/dashboard-card'));
      if (fail) return route.fulfill({ status: 503, json: { message: 'Unavailable' } });
      if (action === 'view') {
        views++;
        card.firstViewedAt ||= serverTime;
      } else {
        dismissals++;
        card.hidden = true;
      }
      return route.fulfill({ json: { success: true, card, serverTime } });
    }
    if (pathname.endsWith('/receipt-pdf')) return route.fulfill({ body: '%PDF-1.4\n%%EOF', contentType: 'application/pdf' });
    if (pathname.startsWith('/api/')) return ok([]);
    if (origin === base && request.method() === 'GET') return route.continue();
    return route.abort();
  });

  const a = page.getByTestId('customer-rejected-booking-card');
  const b = page.getByTestId('customer-service-complete-card');
  const overview = page.locator('.customer-overview-grid');
  const garage = page.locator('.customer-garage-section');
  const close = el => el.getByRole('button', { name: /Dismiss/ });
  const toggle = el => el.getByRole('button', { name: /details for/i });
  const visibility = state => page.evaluate(value => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value });
    Object.defineProperty(document, 'hidden', { configurable: true, value: value !== 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
  const widths = [1920, 1440, 1280, 1024, 768, 430, 390, 375, 320];
  const layout = async (label, elements) => {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 1150 });
      await page.waitForTimeout(230);
      const home = await page.locator('.customer-dashboard-home').boundingBox();
      for (const el of elements) {
        assert.ok(await el.evaluate(node => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().right <= innerWidth + 1), label + width);
        if (elements.length === 1) assert.equal((await el.boundingBox()).width, home.width);
      }
      if (elements.length === 2) {
        const [left, right] = await Promise.all(elements.map(el => el.boundingBox()));
        assert.equal(Math.abs(left.y - right.y) < 1, home.width >= 660);
      }
      if (process.env.DASHBOARD_SCREENSHOTS && [1440, 390].includes(width)) {
        await overview.evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
        await page.waitForTimeout(200);
        const top = await overview.boundingBox(), bottom = await garage.boundingBox();
        const first = elements[0] && await elements[0].boundingBox();
        if (first && label !== 'expanded') {
          await page.screenshot({ path: process.env.DASHBOARD_SCREENSHOTS + '/' + label + '-cards' + width + '.png',
            clip: { x: top.x, width: top.width, y: first.y - 7, height: bottom.y - first.y + 77 } });
        }
        await page.screenshot({ path: process.env.DASHBOARD_SCREENSHOTS + '/' + label + width + '.png',
          clip: { x: top.x, width: top.width, y: top.y, height: Math.min(1148 - top.y, bottom.y - top.y + 70) } });
      }
    }
  };

  await page.goto(base + '/customer/dashboard');
  await a.waitFor();
  await page.waitForTimeout(1400);
  assert.equal(views, 0, 'off screen');
  await visibility('hidden');
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.waitForTimeout(1400);
  assert.equal(views, 0, 'background');
  await visibility('visible');
  await page.waitForTimeout(450);
  await visibility('hidden');
  await page.waitForTimeout(800);
  assert.equal(views, 0, 'interrupted dwell');
  fail = true;
  await visibility('visible');
  await page.getByText(/Could not save your view/).first().waitFor();
  assert.equal(views, 0);
  fail = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(1600);
  assert.equal(views, 1);
  await page.reload();
  await a.waitFor();
  await b.waitFor();
  await page.locator('[data-card="status"]').getByText('No active service').waitFor();
  await layout('both', [a, b]);
  assert.equal(views, 1);
  await a.getByRole('button', { name: 'Book again' }).click();
  await page.locator('.customer-booking-modal').waitFor();
  await page.locator('.customer-booking-modal-backdrop').click({ position: { x: 2, y: 2 } });
  await a.waitFor();
  await b.getByRole('button', { name: 'View receipt' }).click();
  await page.getByRole('dialog', { name: 'Payment receipt' }).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(dismissals, 0);
  rejected.rejectionReason = 'R'.repeat(240);
  done.bookingReference = 'B'.repeat(180);
  await page.reload();
  await toggle(a).click();
  await toggle(b).click();
  await b.getByText(done.bookingReference, { exact: true }).waitFor();
  await layout('expanded', [a, b]);
  rejected.rejectionReason = 'Wrong transaction';
  done.bookingReference = 'ASPF-261219-1ACE1F1F8D';
  await page.reload();
  fail = true;
  await close(a).click();
  await page.getByText('Could not dismiss this card. Please try again.').first().waitFor();
  assert.ok(await a.isVisible());
  fail = false;
  await close(a).focus();
  await page.keyboard.press('Enter');
  await a.waitFor({ state: 'detached' });
  await layout('completion', [b]);
  const connected = page.waitForEvent('console', message => message.text().includes('[Socket] Connected:'));
  await page.reload();
  await connected;
  await b.waitFor();
  assert.equal(await a.count(), 0);
  // A later rejection of this booking is a new event. A stale read of the
  // original event must never be able to reverse the confirmed dismissal.
  rejection.hidden = false;
  rejected.rejectedAt = rejection.event = iso(start - 10000);
  sessions.get('fixture-' + (sessions.size - 1)).push('42["orderUpdated",{"dashboardCards":true}]');
  await a.waitFor();
  await close(b).click();
  await b.waitFor({ state: 'detached' });
  await layout('rejection', [a]);
  const garageOffset = async () => (await garage.boundingBox()).y - (await overview.boundingBox()).y;
  const before = await garageOffset();
  await close(a).click();
  await a.waitFor({ state: 'detached' });
  assert.equal(dismissals, 3);
  assert.ok(await garageOffset() < before);
  assert.equal(await overview.evaluate(el => el.nextElementSibling.classList.contains('customer-garage-section')), true);
  await layout('empty', []);
  completion.hidden = rejection.hidden = false;
  rows = [...rows, { ...done, _id: '610000000000000000000008', customerTrackingState: 'live',
    paymentStatus: 'partially_paid', status: 'ready_for_payment', serviceTrackingStage: 'ready_pickup' }];
  await page.reload();
  await page.getByText('Ready for pickup · Balance due').waitFor();
  assert.equal(await a.count() + await b.count(), 0);
  rows = [rejected, done, { ...done, _id: '610000000000000000000009', status: 'pending_confirmation',
    customerTrackingState: 'live', paymentStatus: 'unpaid' }];
  rejection.firstViewedAt = null;
  await page.reload();
  await page.getByText('Pending confirmation', { exact: true }).first().waitFor();
  await page.waitForTimeout(1200);
  assert.equal(await a.count(), 0);
  assert.equal(views, 1);
  rows = [rejected, done];
  rejection.firstViewedAt = iso(start - day + 4200);
  completion.event = done.customerTrackingCompletedAt = iso(start - day + 2600);
  const sentAt = Date.now();
  await page.route('**/api/bookings?*', async route => {
    serverTime = iso(start + Date.now() - sentAt);
    await route.fallback();
  });
  await page.reload();
  await a.waitFor();
  await b.waitFor();
  await b.waitFor({ state: 'detached' });
  assert.ok(await a.isVisible());
  await a.waitFor({ state: 'detached' });
  assert.equal(views, 1);
  await page.reload();
  await garage.waitFor();
  assert.equal(await a.count() + await b.count(), 0, 'historical records stay hidden');
  assert.deepEqual(errors, []);
});
