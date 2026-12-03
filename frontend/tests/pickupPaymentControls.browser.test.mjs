import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { computeBillingTotals } from '../../backend/utils/billingTotals.js';

process.env.ENCRYPTION_KEY ||= '12345678901234567890123456789012';
const { issueServiceReceipt } = await import('../../backend/utils/issuedReceipt.utils.js');

const base = process.env.POS_TEST_URL;
const evidenceDir = process.env.POS_TEST_EVIDENCE_DIR;
const orderId = '610000000000000000000001';
const customerId = '610000000000000000000002';
const order = {
  _id: orderId, orderId, bookingReference: 'ASPF-PICKUP-FIXTURE', orderNumber: 'ORD-PICKUP-FIXTURE',
  customer: { _id: customerId, name: 'Pickup Fixture' }, customerName: 'Pickup Fixture',
  vehicleMake: 'Toyota', vehicleModel: 'Vios', vehicleYear: 2025, vehiclePlate: 'QA1234',
  serviceType: 'SPF 80 — Essential', status: 'in_progress', serviceTrackingStage: 'ready_pickup',
  paymentStatus: 'partially_paid', posQueueStatus: 'balance_pickup_queue',
  eligibilitySummary: { readyForFinalPayment: true }, remainingBalance: 7499, totalPrice: 7999,
};
const executablePath = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium', '/usr/bin/google-chrome'].find(path => path && existsSync(path));
const date = new Date().toISOString();

for (const scenario of ['cash', 'gcash', 'cash-added-tax', 'conflict', 'restricted']) {
  test(`Sales POS loaded pickup adjustments and ${scenario}`, { skip: !base, timeout: 45_000 }, async () => {
    const browser = await chromium.launch({ executablePath });
    try {
      const page = await browser.newPage({ viewport: { width: 1640, height: 1070 } });
      const user = { _id: '610000000000000000000003', role: 'sales', name: 'Fixture Cashier', isActive: true,
        email: 'cashier@example.test', otpVerified: true };
      const claims = Buffer.from(JSON.stringify({ id: user._id, role: user.role, otpVerified: true, exp: Date.now() / 1000 + 3600 })).toString('base64url');
      await page.addInitScript(token => localStorage.setItem('autospf_token', token), `e30.${claims}.fixture`);
      let billing = {
        order: orderId, status: scenario === 'restricted' ? 'checked_out' : 'updated', version: 3,
        lineItems: [{ name: order.serviceType, unitPrice: 7999, quantity: 1 }],
        downpayment: 500, reservationCredit: 500, discount: { discountType: 'fixed', value: 0 },
        taxVatAmount: 0, taxTreatment: 'exclusive', additionalFees: 0,
      };
      if (scenario === 'restricted') Object.assign(billing, { discount: { discountType: 'fixed', value: 110 }, taxVatAmount: 20 });
      billing.computed = computeBillingTotals(billing);
      let putCount = 0;
      let checkout;
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', async route => {
        const request = route.request();
        const { pathname, origin } = new URL(request.url());
        const send = (data, status = 200) => route.fulfill({ status, json: data });
        const ok = data => send({ success: true, data });
        const apiPath = pathname.replace(/^\/api/, '');
        if (apiPath === '/auth/me') return ok(user);
        if (apiPath === '/bookings/queue/balance-pickup') return ok(checkout ? [] : [{ ...order, remainingBalance: billing.computed.balanceDue }]);
        if (apiPath === `/orders/${orderId}/pos-queue-load`) return ok({ order, billing });
        if (apiPath === `/orders/${orderId}/billing` && request.method() === 'PUT') {
          putCount++;
          const changes = request.postDataJSON();
          assert.equal(changes.expectedVersion, billing.version);
          if (scenario === 'conflict') return send({ success: false, code: 'BILLING_CHANGED', message: 'Billing changed. Reload order.' }, 409);
          billing = { ...billing, ...changes, version: billing.version + 1 };
          billing.computed = computeBillingTotals(billing);
          return ok(billing);
        }
        if (apiPath === `/orders/${orderId}/billing/checkout`) {
          checkout = request.postDataJSON();
          assert.equal(checkout.expectedVersion, billing.version);
          assert.equal(checkout.expectedBalance, billing.computed.balanceDue);
          const snapshot = issueServiceReceipt({
            order, staffName: user.name, issuedAt: date, invoiceId: 'INV-PICKUP-PAYMENT', invoiceNumber: 'INV-A4-PICKUP-FIXTURE',
            items: billing.lineItems.map(line => ({ ...line, price: line.unitPrice })),
            priorLedger: [{ _id: 'reservation', transactionType: 'reservation_fee', status: 'succeeded', amountVerified: billing.downpayment }],
            financials: {
              subtotal: billing.computed.subtotal, discount: billing.computed.discountTotal, discountDetails: billing.discount,
              tax: billing.taxVatAmount, taxTreatment: billing.taxTreatment, additionalFees: billing.additionalFees,
              balanceDue: 0, totalPaid: billing.computed.balanceDue, serviceTotal: billing.computed.grandTotal, priorPayments: billing.downpayment,
              paymentMethod: checkout.paymentMethod, cashReceived: checkout.cashReceived,
              changeGiven: checkout.cashReceived == null ? null : checkout.cashReceived - billing.computed.balanceDue,
              paymentReference: checkout.paymentReference,
            },
          });
          return ok({ invoiceNumber: snapshot.invoiceNumber, paymentId: 'fixture-payment',
            receipt: { receiptSnapshot: snapshot }, snapshot: { settlement: snapshot } });
        }
        if (pathname.startsWith('/api/') || (origin === base && request.resourceType() === 'fetch' && !pathname.startsWith('/src/'))) return ok([]);
        if (origin === base) return route.continue();
        return route.abort();
      });
      const screenshot = async name => {
        if (!evidenceDir) return;
        await mkdir(evidenceDir, { recursive: true });
        await page.screenshot({ path: join(evidenceDir, name + '.png') });
      };
      await page.goto(base + '/sales/dashboard');
      await page.getByRole('button', { name: 'POS', exact: true }).click({ timeout: 20_000 });
      await page.getByRole('button', { name: /Pickup queue/ }).click();
      await page.getByRole('button', { name: /Pickup Fixture.*Saved balance/ }).click();
      await page.getByRole('heading', { name: 'Billing workspace' }).waitFor();
      const summary = page.getByRole('region', { name: 'Payment Summary' });
      await summary.getByText('Original total', { exact: true }).waitFor();
      await summary.getByText('VAT / Tax', { exact: true }).waitFor();
      await summary.getByText('Paid / downpayment applied', { exact: true }).waitFor();
      if (scenario === 'restricted') {
        await summary.getByText('This bill has already been checked out.').waitFor();
        assert.ok(await summary.getByRole('button', { name: 'Edit discount' }).isDisabled());
        assert.ok(await summary.getByRole('button', { name: 'Adjust', exact: true }).isDisabled());
        assert.match(await summary.innerText(), /₱110\.00[\s\S]*₱20\.00/);
        await screenshot('pickup-restricted');
        return;
      }
      await summary.getByRole('button', { name: 'Add discount' }).waitFor();
      assert.match(await summary.innerText(), /₱7,999\.00[\s\S]*₱500\.00[\s\S]*₱7,499\.00/);
      if (scenario === 'cash') await screenshot('pickup-controls');
      await summary.getByRole('button', { name: 'Add discount' }).click();
      const discountDialog = page.getByRole('dialog', { name: 'Add discount' });
      const percentage = scenario === 'gcash';
      if (percentage) await discountDialog.getByRole('button', { name: 'Percentage' }).click();
      await discountDialog.getByLabel('Discount Value').fill(percentage ? '4' : '200');
      await discountDialog.getByLabel(/Reason/).selectOption('Loyalty');
      await discountDialog.getByRole('button', { name: 'Apply discount' }).click();
      await summary.getByLabel('Cash Received').fill('7500');
      assert.equal(await summary.getByRole('button', { name: /Complete Cash Payment/ }).isEnabled(), true);
      await summary.getByRole('button', { name: 'Adjust', exact: true }).click();
      const tax = scenario === 'cash' ? 0 : 50;
      await summary.getByLabel('VAT / tax amount').fill(String(tax));
      if (scenario === 'gcash') await summary.getByLabel('Tax treatment').selectOption('inclusive');
      assert.ok(await summary.getByRole('button', { name: /Complete Cash Payment/ }).isDisabled());
      await summary.getByRole('button', { name: 'Apply tax adjustment' }).click();
      const due = percentage ? 7179.04 : tax === 0 ? 7299 : 7349;
      const formattedDue = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(due);
      await summary.getByText(formattedDue, { exact: true }).first().waitFor();
      const queue = page.getByRole('button', { name: /Pickup queue/ });
      assert.match(await queue.innerText(), /Saved balance ₱7,499\.00/);
      await summary.getByText('Draft Total Due', { exact: true }).waitFor();
      assert.equal(putCount, 0);
      if (percentage) {
        await screenshot('pickup-draft-before-save');
        await page.getByRole('button', { name: 'Save charges', exact: true }).click();
        await page.getByText('Billing saved', { exact: true }).waitFor();
        await queue.getByText('Pickup · Saved balance ' + formattedDue, { exact: true }).waitFor();
        await summary.getByText('Total Due', { exact: true }).waitFor();
        await screenshot('pickup-queue-after-save');
        await summary.getByRole('button', { name: 'GCash', exact: true }).click();
        assert.equal(Number(await summary.getByLabel('Amount Received').inputValue()), due);
        await summary.getByLabel('GCash Reference Number').fill('FIXTURE123');
      } else {
        await summary.getByLabel('Cash Received').fill('7500');
        await summary.getByText(tax ? '₱151.00' : '₱201.00', { exact: true }).waitFor();
      }
      if (scenario === 'cash') await screenshot('pickup-adjusted-cash');
      await summary.getByRole('button', { name: /Complete (Cash|GCash) Payment/ }).click();
      const confirmation = page.getByRole('dialog', { name: /^Confirm (Cash|GCash) Payment$/ });
      for (const label of ['Original charges', percentage ? 'Discount (4%)' : 'Fixed discount',
        percentage ? 'Tax included in prices' : tax ? 'VAT / tax added' : 'VAT / tax (zero recorded)',
        'Reservation fee applied', 'Final amount due', 'Current payment', percentage ? 'GCash reference' : 'Cash tendered',
        'Fixture Cashier']) {
        await confirmation.getByText(label, { exact: true }).waitFor();
      }
      await confirmation.getByText(formattedDue, { exact: true }).first().waitFor();
      if (scenario !== 'conflict') await screenshot(`confirm-${scenario}`);
      await confirmation.getByRole('button', { name: /^Confirm (GCash )?Payment$/ }).click();
      if (scenario === 'conflict') {
        await summary.getByText(/Reload this pickup order before adjusting/).first().waitFor();
        assert.equal(putCount, 1);
        assert.equal(checkout, undefined);
        return;
      }
      const receipt = page.getByRole('dialog', { name: 'Payment receipt' });
      await receipt.frameLocator('iframe').getByText('Final Payment Receipt', { exact: true }).waitFor();
      assert.equal(putCount, scenario === 'gcash' ? 2 : 1);
      assert.deepEqual(billing.discount, { discountType: percentage ? 'percent' : 'fixed', value: percentage ? 4 : 200, reason: 'Loyalty' });
      assert.equal(billing.taxVatAmount, tax);
      const document = receipt.frameLocator('iframe');
      await document.getByText('INV-PICKUP-PAYMENT', { exact: true }).waitFor();
      await document.getByText('INV-A4-PICKUP-FIXTURE', { exact: true }).waitFor();
      await document.getByText(percentage ? 'Tax included in prices' : tax ? 'VAT / tax added' : 'VAT / tax (zero recorded)', { exact: true }).waitFor();
      await receipt.getByRole('button', { name: 'Download PDF', exact: true }).waitFor();
      assert.equal(checkout.expectedBalance, due);
      if (scenario === 'gcash') assert.deepEqual([checkout.amountReceived, checkout.paymentReference], [due, 'FIXTURE123']);
      else assert.equal(checkout.cashReceived, 7500);
      if (scenario === 'cash') {
        await screenshot('pickup-final-receipt');
        const [download] = await Promise.all([
          page.waitForEvent('download'),
          receipt.getByRole('button', { name: 'Download PDF', exact: true }).click(),
        ]);
        assert.equal(download.suggestedFilename(), 'AutoSPF-Receipt-INV-PICKUP-PAYMENT.pdf');
        if (evidenceDir) await download.saveAs(join(evidenceDir, download.suggestedFilename()));
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });
}
