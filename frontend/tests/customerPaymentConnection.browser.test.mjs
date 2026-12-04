import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { chromium } from 'playwright-core';

const base = process.env.CUSTOMER_PAYMENT_TEST_URL;
const executablePath = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium', '/usr/bin/google-chrome'].find(path => path && existsSync(path));
const apiOrigin = 'https://nu-capstone-project.onrender.com';
const paymentsPath = '/api/payments/my';
const paymentId = '610000000000000000000001';
const receiptPath = `${paymentsPath}/${paymentId}/receipt`;
const user = {
  _id: '610000000000000000000002', role: 'customer', name: 'Fixture Customer',
  email: 'customer@example.test', isActive: true, otpVerified: true,
};
const claims = Buffer.from(JSON.stringify({ id: user._id, role: user.role, otpVerified: true, exp: Date.now() / 1000 + 3600 })).toString('base64url');
const token = `e30.${claims}.fixture`;
const transaction = {
  paymentId, transactionId: 'PAY-FIXTURE-01', transactionType: 'service_balance',
  paymentStatus: 'succeeded', effectiveAt: '2026-12-01T12:00:00Z', method: 'cash',
  signedAmount: 7179.04, amountVerified: 7179.04, receiptAvailable: true,
  services: [{ name: 'Ceramic coating' }],
};
const history = {
  success: true, transactions: [transaction], summary: { totalPaid: 7179.04, paymentCount: 1, refundTotal: 0 },
};
const receipt = {
  ...transaction, receiptNumber: 'OR-FIXTURE-01', receiptKind: 'official_service',
  issuedAt: transaction.effectiveAt, paymentDate: transaction.effectiveAt, paymentMethod: 'cash',
  customer: { name: user.name }, vehicle: { description: '2025 Toyota Vios', plate: 'QA1234' },
  subtotal: 7179.04, serviceTotal: 7179.04, totalPaid: 7179.04, totalReceived: 7179.04,
  priorPayments: 0, balanceDue: 0, discount: 0, tax: 0, additionalFees: 0,
  lineItems: [{ name: 'Ceramic coating', quantity: 1, unitPrice: 7179.04, amount: 7179.04 }],
};

async function withCustomer(run, handleApi = () => undefined, init) {
  const browser = await chromium.launch({ executablePath });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(7000);
    const observed = { requests: [], failures: [], diagnostics: [], socketPackets: [] };
    const socketReady = Promise.withResolvers();
    observed.socketReady = socketReady.promise;
    await page.addInitScript(value => localStorage.setItem('autospf_token', value), token);
    if (init) await page.addInitScript(init);
    page.on('console', message => {
      const text = message.text();
      if (text.includes('[Socket] Connected:')) socketReady.resolve();
      if (message.type() === 'error' && text.includes('[API ERROR ')) observed.diagnostics.push(text);
    });
    page.on('requestfailed', request => {
      const { pathname } = new URL(request.url());
      if (pathname.startsWith(paymentsPath)) observed.failures.push([pathname, request.failure().errorText]);
    });
    await page.route('**/*', async route => {
      const request = route.request();
      const { origin, pathname, searchParams } = new URL(request.url());
      if (origin === apiOrigin && pathname === '/socket.io/') {
        const send = body => route.fulfill({ body, contentType: 'text/plain; charset=UTF-8' });
        if (!searchParams.has('sid')) {
          return send('0' + JSON.stringify({ sid: 'engine-fixture', upgrades: [], pingInterval: 25000, pingTimeout: 20000, maxPayload: 100000 }));
        }
        if (request.method() === 'POST') {
          if (request.postData()?.startsWith('40')) observed.socketPackets.push('40{"sid":"socket-fixture"}');
          return send('ok');
        }
        await new Promise(resolve => setTimeout(resolve, 100));
        return send(observed.socketPackets.shift() || '6');
      }
      if (pathname.startsWith('/api/')) {
        observed.requests.push({ origin, pathname, authorization: request.headers().authorization });
        const handled = handleApi(route, pathname, observed);
        if (handled) return handled;
        if (pathname === '/api/auth/me') return route.fulfill({ json: { success: true, data: user } });
        if (pathname === paymentsPath) return route.fulfill({ json: history });
        if (pathname === receiptPath) return route.fulfill({ json: { success: true, data: receipt } });
        return route.fulfill({ json: { success: true, data: [] } });
      }
      if (origin === base) return route.continue();
      return route.abort();
    });
    await page.goto(`${base}/customer/dashboard?section=payments`);
    await run(page, observed);
  } finally {
    await browser.close();
  }
}

function connectionToast(page) {
  return page.getByText('Connection Error', { exact: true });
}

test('Payment History coalesces refreshes and keeps a valid response', { skip: !base, timeout: 30_000 }, async () => {
  const slowRefresh = Promise.withResolvers();
  let historyRequests = 0;
  await withCustomer(async (page, observed) => {
    await page.getByRole('heading', { name: 'Payment History' }).waitFor();
    await page.getByLabel('All-time payment summary').getByText('₱7,179.04').waitFor();
    const refresh = page.getByRole('button', { name: 'Refresh payment history' });
    const firstRefresh = page.waitForRequest(request => new URL(request.url()).pathname === paymentsPath);
    await refresh.click();
    await firstRefresh;
    await observed.socketReady;
    observed.socketPackets.push(
      '42["db_change",{"collection":"payments","operationType":"update"}]',
      '42["db_change",{"collection":"invoicerecords","operationType":"update"}]',
    );
    // Allow the Socket.IO poll and the history debounce to deliver the invalidation.
    await new Promise(resolve => setTimeout(resolve, 600));
    assert.equal(await connectionToast(page).count(), 0, observed.diagnostics.join('\n'));
    assert.equal(historyRequests, 2, 'refreshes must wait for the active request');
    const followup = page.waitForRequest(request => new URL(request.url()).pathname === paymentsPath);
    slowRefresh.resolve();
    assert.equal((await (await followup).response())?.status(), 200);
    assert.equal(historyRequests, 3);
    assert.deepEqual(observed.failures, []);
    assert.equal(await connectionToast(page).count(), 0);
    assert.ok(observed.requests.filter(request => request.pathname === paymentsPath).every(request => (
      request.origin === apiOrigin && request.authorization === `Bearer ${token}`
    )));
  }, (route, path) => {
    if (path !== paymentsPath) return;
    historyRequests += 1;
    if (historyRequests === 2) return slowRefresh.promise.then(() => route.fulfill({ json: history }));
  });
});

test('Closing a pending receipt cancels it quietly and reopening displays the receipt', { skip: !base, timeout: 30_000 }, async () => {
  let firstReceipt = true;
  await withCustomer(async (page, observed) => {
    const openReceipt = page.getByRole('button', { name: `View Receipt for ${transaction.transactionId}` }).first();
    const firstRequest = page.waitForRequest(request => new URL(request.url()).pathname === receiptPath);
    await openReceipt.click();
    await firstRequest;
    const canceled = page.waitForEvent('requestfailed', request => new URL(request.url()).pathname === receiptPath);
    await page.getByRole('button', { name: 'Back to Payment History' }).click();
    await canceled;
    assert.equal(await connectionToast(page).count(), 0, observed.diagnostics.join('\n'));
    await openReceipt.click();
    const frame = page.frameLocator('iframe[title="Official service receipt OR-FIXTURE-01"]');
    await frame.getByText('Ceramic coating', { exact: true }).waitFor();
    assert.deepEqual(observed.failures, [[receiptPath, 'net::ERR_ABORTED']]);
  }, (route, path) => {
    if (path !== receiptPath || !firstReceipt) return;
    firstReceipt = false;
    return Promise.resolve(); // Leave the request pending so navigation aborts the browser XHR.
  });
});

test('A real Payment History network failure shows an error and can be retried', { skip: !base, timeout: 30_000 }, async () => {
  let firstHistory = true;
  await withCustomer(async (page, observed) => {
    await connectionToast(page).waitFor();
    const loadError = page.getByRole('alert').filter({ hasText: 'Could not load payment history' });
    await loadError.getByRole('button', { name: 'Try again' }).click();
    await page.getByLabel('All-time payment summary').getByText('₱7,179.04').waitFor();
    assert.deepEqual(observed.failures, [[paymentsPath, 'net::ERR_INTERNET_DISCONNECTED']]);
  }, (route, path) => {
    if (path !== paymentsPath || !firstHistory) return;
    firstHistory = false;
    return route.abort('internetdisconnected');
  });
});

test('A Payment History timeout gets its own message and retry', { skip: !base, timeout: 30_000 }, async () => {
  let firstHistory = true;
  await withCustomer(async (page) => {
    await page.getByText('Request timed out', { exact: true }).waitFor();
    assert.equal(await connectionToast(page).count(), 0);
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.getByLabel('All-time payment summary').getByText('₱7,179.04').waitFor();
  }, (_route, path) => {
    if (path !== paymentsPath || !firstHistory) return;
    firstHistory = false;
    return Promise.resolve(); // Hold the first response until the browser XHR times out.
  }, () => {
    // Exercise the native XHR timeout without waiting for the compiled 45-second deadline.
    const open = XMLHttpRequest.prototype.open;
    const send = XMLHttpRequest.prototype.send;
    const histories = new WeakSet();
    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      if (new URL(url, location.href).pathname === '/api/payments/my') histories.add(this);
      return open.call(this, method, url, ...rest);
    };
    XMLHttpRequest.prototype.send = function (...args) {
      if (histories.has(this)) this.timeout = 250;
      return send.apply(this, args);
    };
  });
});

test('The dashboard shares bookings across Payment History and Documents and loads onboarding on demand', { skip: !base, timeout: 30_000 }, async () => {
  await withCustomer(async (page, observed) => {
    await page.getByRole('heading', { name: 'Payment History' }).waitFor();
    await page.getByRole('button', { name: 'Documents', exact: true }).click();
    await page.getByRole('heading', { name: 'Documents' }).waitFor();
    await page.getByRole('button', { name: 'Payment History', exact: true }).click();
    await page.getByRole('heading', { name: 'Payment History' }).waitFor();
    const requestsTo = path => observed.requests.filter(request => request.pathname === path).length;
    assert.equal(requestsTo('/api/bookings'), 1);
    assert.equal(requestsTo('/api/customers/me'), 0);
    const onboarding = page.waitForResponse(response => new URL(response.url()).pathname === '/api/customers/me');
    await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
    assert.equal((await onboarding).status(), 200);
    assert.equal(requestsTo('/api/bookings'), 1);
    assert.equal(requestsTo('/api/customers/vehicles'), 1);
  });
});
