import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright-core';

const base = process.env.SALES_TRANSACTIONS_TEST_URL;
const evidence = process.env.SALES_TRANSACTIONS_EVIDENCE_DIR;
const beforeOnly = process.env.SALES_TRANSACTIONS_BASELINE === '1';
const executablePath = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium', '/usr/bin/google-chrome'].find(path => path && existsSync(path));
const date = new Date().toISOString();
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const earlier = today.slice(0, 8) + '01';
const rows = Array.from({ length: 12 }, (_, index) => {
  const serial = String(index + 1).padStart(2, '0');
  const id = 'INV-FIXTURE-LONG-TRANSACTION-' + serial;
  const amount = index === 0 ? 7179.04 : 500 + index;
  const invoiceNumber = 'INV-A4-FIXTURE-' + serial;
  const snapshot = {
    receiptKind: 'official_service', receiptNumber: id, invoiceNumber, transactionNumber: id,
    bookingReference: 'ASPF-FIXTURE-' + serial, orderNumber: 'ORD-FIXTURE-' + serial,
    issuedAt: date, paymentDate: date, staffName: 'Maria Santos', paymentMethod: 'cash', paymentStatus: 'succeeded',
    customer: { name: 'Alex Rivera', phone: '09170000000' }, vehicle: { description: '2025 Toyota Corolla Cross', plate: 'QAF1001' },
    lineItems: [{ name: 'Ceramic coating and exterior paint protection', quantity: 1, unitPrice: 7999, amount: 7999 }],
    originalBookingTotal: 7999, subtotal: 7999, tax: 50, taxTreatment: 'inclusive', discount: 319.96,
    discountDetails: { discountType: 'percent', value: 4, reason: 'Loyalty' },
    serviceTotal: 7679.04, priorPayments: 500, totalPaid: 7179.04, totalReceived: 7679.04, balanceDue: 0,
    summaryRows: [{ label: 'Subtotal', value: 7999 }, { label: 'Discount (4%)', value: 319.96, negative: true },
      { label: 'Tax included in prices', value: 50 }, { label: 'Reservation fee paid', value: 500, negative: true },
      { label: 'Current payment applied', value: 7179.04 }, { label: 'Remaining balance', value: 0 }],
  };
  return {
    transactionId: id, paymentId: '6100000000000000000000' + serial, orderNumber: snapshot.orderNumber,
    bookingReference: snapshot.bookingReference, invoiceId: id, customerName: index ? 'Fixture Customer ' + serial : 'Alex Rivera',
    customerPhone: '09170000000', vehiclePlate: 'QAF1001', vehicleInfo: snapshot.vehicle.description, services: snapshot.lineItems.map(line => ({ name: line.name, price: line.unitPrice, qty: 1 })),
    subtotal: 7999, serviceTotal: 7679.04, discountAmount: index ? 0 : 319.96, refundableBalance: index ? 0 : amount,
    amountSubmitted: amount, signedAmount: index === 11 ? 0 : amount, amountVerified: index === 11 ? 0 : amount,
    method: index % 2 === 0 ? 'cash' : 'gcash', status: index === 11 ? 'pending' : 'succeeded', bookingStatus: 'completed',
    transactionType: index ? 'reservation_fee' : 'service_balance', effectiveAt: index === 11 ? null : date, submittedAt: date,
    ...(index === 0 && { receiptSnapshot: snapshot }),
  };
});

async function loadSales(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: 1000 } });
  const user = { _id: '610000000000000000000099', role: 'sales', name: 'Fixture Cashier', isActive: true, email: 'cashier@example.test' };
  const claims = Buffer.from(JSON.stringify({ id: user._id, role: user.role, otpVerified: true, exp: Date.now() / 1000 + 3600 })).toString('base64url');
  await page.addInitScript(token => localStorage.setItem('autospf_token', token), `e30.${claims}.fixture`);
  const calls = [];
  await page.route('**/*', async route => {
    const req = route.request();
    const { origin, pathname, searchParams } = new URL(req.url());
    const apiPath = pathname.replace(/^\/api/, '');
    const ok = data => route.fulfill({ json: { success: true, data } });
    if (apiPath === '/auth/me') return ok(user);
    if (apiPath === '/payments' && req.method() === 'GET') return ok(rows);
    if (apiPath === '/sales-analytics/report') {
      const from = searchParams.get('from') || earlier;
      const to = searchParams.get('to') || today;
      calls.push({ from, to });
      const inRange = to >= today;
      return ok({
        range: { from, to, key: searchParams.get('range'), timeZone: 'Asia/Manila' },
        kpis: { netCollectedRevenue: inRange ? 12234.04 : 0 },
        secondary: { pendingVerification: inRange ? 511 : 0, pendingVerificationCount: inRange ? 1 : 0 },
        paymentMethods: inRange ? [{ method: 'cash', amount: 9709.04, verifiedTransactions: 6 },
          { method: 'gcash', amount: 2525, verifiedTransactions: 5 }] : [],
        revenueTrend: [], topServices: [], serviceMix: [],
      });
    }
    if (apiPath === '/invoices/INV-A4-FIXTURE-01') return ok({ snapshot: { settlement: rows[0].receiptSnapshot } });
    if (apiPath === `/payments/${rows[0].paymentId}/document`) return ok(rows[0].receiptSnapshot);
    if (apiPath.endsWith('/refunds')) {
      calls.push('refund');
      return route.fulfill({ status: 409, json: { success: false } });
    }
    if (pathname.startsWith('/api/')) return ok([]);
    if (origin === base) return route.continue();
    return route.abort();
  });
  await page.goto(base + '/sales/dashboard');
  await page.getByRole('button', { name: 'Transactions', exact: true }).click();
  const table = page.getByRole('table');
  if (beforeOnly) await table.getByText(rows[0].transactionId, { exact: true }).waitFor();
  else await table.getByRole('button', { name: `View transaction details for ${rows[0].transactionId}` }).waitFor();
  return { page, calls };
}

async function screenshot(page, name) {
  if (!evidence) return;
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: join(evidence, name + '.png'), animations: 'disabled' });
}

test('Transactions browser baseline', { skip: !base || !beforeOnly, timeout: 30_000 }, async () => {
  const browser = await chromium.launch({ executablePath });
  try {
    const { page } = await loadSales(browser, 1440);
    await page.getByText('Total Records', { exact: true }).waitFor();
    await screenshot(page, 'transactions-before-1440');
  } finally {
    await browser.close();
  }
});

for (const width of [480, 768, 1280, 1440, 1920]) {
  test(`Sales transactions layout at ${width}px`, { skip: !base || beforeOnly, timeout: 45_000 }, async () => {
    const browser = await chromium.launch({ executablePath });
    try {
      const { page } = await loadSales(browser, width);
      const table = page.getByRole('table', { name: 'Sales transactions' });
      const region = page.getByRole('region', { name: 'Scrollable transaction table' });
      const firstId = table.getByRole('button', { name: `View transaction details for ${rows[0].transactionId}` });
      const actions = table.getByRole('button', { name: `Actions for ${rows[0].transactionId}` });
      assert.equal(await firstId.getAttribute('title'), rows[0].transactionId);
      const dimensions = await region.evaluate(el => ({ width: el.clientWidth, content: el.scrollWidth }));
      if (width >= 1280) assert.ok(dimensions.content <= dimensions.width + 2, JSON.stringify(dimensions));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const header = table.getByRole('columnheader', { name: 'Actions', exact: true });
      const row = table.getByRole('row').nth(1);
      const headerBox = await header.boundingBox();
      const actionsCell = row.getByRole('cell').last();
      const actionBox = await actionsCell.boundingBox();
      assert.ok(Math.abs(headerBox.x - actionBox.x) < 1);
      assert.equal(await actionsCell.evaluate(el => getComputedStyle(el).position), 'sticky');
      assert.notEqual(await actionsCell.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
      await screenshot(page, `transactions-after-${width}`);
      if (width === 768) {
        assert.ok(dimensions.content > dimensions.width && dimensions.width > 416);
        const initialId = await firstId.boundingBox();
        const initialActions = await actions.boundingBox();
        await region.evaluate(el => { el.scrollLeft = el.scrollWidth; });
        await page.waitForFunction(() => document.querySelector('.sales-transactions-scroll').scrollLeft > 0);
        assert.ok(Math.abs((await firstId.boundingBox()).x - initialId.x) < 2);
        assert.ok(Math.abs((await actions.boundingBox()).x - initialActions.x) < 2);
        await screenshot(page, 'transactions-sticky-scrolled');
        await actions.focus();
        await page.keyboard.press('Enter');
        await page.getByRole('menuitem', { name: 'View transaction details' }).waitFor();
        await page.keyboard.press('Escape');
      }
    } finally {
      await browser.close();
    }
  });
}

test('Sales transactions details, document actions, filters, sorting, selection and export', { skip: !base || beforeOnly, timeout: 60_000 }, async () => {
  const browser = await chromium.launch({ executablePath });
  try {
    const { page, calls } = await loadSales(browser, 1440);
    const table = page.getByRole('table', { name: 'Sales transactions' });
    const txn = rows[0];
    for (const amount of ['₱12,234.04', '₱511.00', '₱9,709.04', '₱2,525.00']) {
      await page.getByText(amount, { exact: true }).first().waitFor();
    }
    const action = async name => {
      await table.getByRole('button', { name: `Actions for ${txn.transactionId}` }).click();
      await page.getByRole('menuitem', { name, exact: true }).click();
    };
    const dismiss = async dialog => {
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
    };
    await table.getByRole('button', { name: `View transaction details for ${txn.transactionId}` }).focus();
    await page.keyboard.press('Enter');
    const details = page.getByRole('dialog', { name: 'Transaction details' });
    for (const value of ['Tax included in prices', 'Discount (4%)', 'Maria Santos', 'Reservation fee paid',
      'Current payment applied', 'Remaining balance', 'ASPF-FIXTURE-01', 'INV-A4-FIXTURE-01']) {
      await details.getByText(value, { exact: true }).waitFor();
    }
    await screenshot(page, 'transactions-details');
    await dismiss(details);
    await action('View receipt');
    const receipt = page.getByRole('dialog', { name: 'Payment receipt' });
    await receipt.frameLocator('iframe').getByText('Final Payment Receipt', { exact: true }).waitFor();
    await dismiss(receipt);
    await action('View invoice');
    const invoice = page.getByRole('dialog', { name: 'Service invoice' });
    await invoice.frameLocator('iframe').getByText('Service Invoice', { exact: true }).waitFor();
    await invoice.frameLocator('iframe').getByText('INV-A4-FIXTURE-01', { exact: true }).waitFor();
    await dismiss(invoice);
    const [printWindow] = await Promise.all([page.waitForEvent('popup'), action('Print receipt')]);
    await printWindow.getByText('Final Payment Receipt', { exact: true }).waitFor();
    await printWindow.close();
    const [pdf] = await Promise.all([page.waitForEvent('download'), action('Download PDF')]);
    assert.match(pdf.suggestedFilename(), /^AutoSPF-Receipt-.*\.pdf$/);
    await action('Create refund');
    const refund = page.getByRole('dialog', { name: 'Post a refund' });
    await refund.waitFor();
    const post = refund.getByRole('button', { name: /Post (full|partial) refund/ });
    assert.ok(await post.isDisabled());
    await refund.getByLabel('Required reason').fill('Test confirmation controls');
    assert.ok(await post.isDisabled());
    await refund.getByRole('checkbox', { name: /confirm the customer refund/ }).check();
    assert.ok(await post.isEnabled());
    await refund.getByRole('button', { name: 'Cancel' }).click();
    assert.ok(!calls.includes('refund'));

    await page.getByRole('combobox', { name: 'Filter payment method' }).selectOption('gcash');
    await page.getByText('6 of 12 transactions in selected dates', { exact: true }).waitFor();
    assert.ok(await page.getByText('₱9,709.04', { exact: true }).isVisible());
    const [csv] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()]);
    const csvText = await readFile(await csv.path(), 'utf8');
    assert.match(csvText, /GCash/);
    assert.doesNotMatch(csvText, /INV-FIXTURE-LONG-TRANSACTION-01/);
    await page.getByRole('combobox', { name: 'Filter payment status' }).selectOption('pending');
    await page.getByText('1 of 12 transactions in selected dates', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
    await page.getByRole('textbox', { name: 'Search transactions' }).fill('Alex Rivera');
    await page.getByText('1 of 12 transactions in selected dates', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
    await table.getByRole('button', { name: 'Amount', exact: true }).focus();
    await page.keyboard.press('Enter');
    await table.locator('th[aria-sort="ascending"]').getByRole('button', { name: 'Amount' }).waitFor();
    await page.getByRole('combobox', { name: 'Sort by' }).selectOption('id');
    await table.getByRole('checkbox', { name: `Select ${txn.transactionId}`, exact: true }).check();
    await page.getByRole('button', { name: /Next/ }).click();
    assert.ok(!(await table.getByRole('checkbox', { name: 'Select all transactions on this page' }).isChecked()));
    await table.getByRole('checkbox', { name: 'Select all transactions on this page' }).check();
    await page.getByText('3 rows selected', { exact: true }).waitFor();
    const [selected] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export Selected' }).click()]);
    assert.match(await readFile(await selected.path(), 'utf8'), /INV-FIXTURE-LONG-TRANSACTION-01/);
    const yesterday = new Date(Date.now() - 86_400_000);
    const priorEnd = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(yesterday);
    if (priorEnd >= earlier) {
      await page.getByLabel('Transactions to date').fill(priorEnd);
      await page.getByText('No transactions found', { exact: true }).waitFor();
      await page.getByText('₱0.00', { exact: true }).first().waitFor();
      assert.ok(calls.some(call => call.to === priorEnd));
    }
  } finally {
    await browser.close();
  }
});
