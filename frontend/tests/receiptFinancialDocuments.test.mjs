import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
process.env.ENCRYPTION_KEY = '12345678901234567890123456789012';
const { issueReservationReceipt, issueServiceReceipt } = await import('../../backend/utils/issuedReceipt.utils.js');

const logo = readFileSync(new URL('../public/images/autospf-logo-trimmed.png', import.meta.url));
const qaDirectory = process.env.CUSTOMER_PAYMENT_QA_DIR;
const order = {
  customerName: 'Fixture Customer', orderNumber: 'ORDER-TEST', bookingReference: 'BOOKING-TEST',
  vehicleYear: '2025', vehicleMake: 'Fixture', vehicleModel: 'Vehicle', serviceType: 'Bodywork',
  pricingSnapshot: { quotedPrice: 1000 }, serviceTotal: 1000,
};
const time = '2026-11-01T15:37:00.000Z';
const reservation = issueReservationReceipt(order, {
  invoiceId: 'RES-TEST', amountVerified: 200, effectiveAt: time, method: 'gcash', paymentReference: 'TEST-123456',
}, 'Fixture Staff');

function serviceReceipt(count = 1, tax = 20, taxTreatment = 'inclusive') {
  const subtotal = 200 * count + 1000;
  return issueServiceReceipt({
    order, staffName: 'Fixture Staff', issuedAt: time, invoiceId: 'SALE-TEST', invoiceNumber: 'INV-TEST',
    items: [{ name: 'Booked package', quantity: 1, price: 1000 }, ...Array.from({ length: count }, (_, index) => ({
      price: 100, quantity: 2, isAddon: true, name: `Service ${index + 1} · Cleaning and protection for interior trim and exterior panels`,
    }))],
    priorLedger: [{ _id: 'prior', transactionType: 'reservation_fee', status: 'succeeded', amount: 200 }],
    financials: {
      subtotal, discount: 100, discountDetails: { discountType: 'fixed', reason: 'Loyalty benefit' },
      tax, taxTreatment, additionalFees: 15, priorPayments: 200,
      serviceTotal: subtotal - 85, totalPaid: subtotal - 285, balanceDue: 0, paymentMethod: 'cash',
      cashReceived: subtotal, changeGiven: 285,
    },
  });
}

let browser, page;
before(async () => {
  const executablePath = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium', '/usr/bin/google-chrome'].find(path => path && existsSync(path));
  browser = await chromium.launch({ executablePath });
  page = await browser.newPage();
  await page.route('**/*', route => route.fulfill(route.request().url().endsWith('.png')
    ? { contentType: 'image/png', body: logo } : { contentType: 'text/html', body: '<html></html>' }));
  await page.goto('http://receipt.test/');
  const bundle = await build({
    stdin: { contents: `
      export { buildDetailedReceiptHtml, createDetailedReceiptPdfBlob } from './src/lib/receipt-document';
      export { officialReceiptFromCustomerPayment } from './src/lib/customer-payment-history';
      export { buildMobileReceiptHtml } from '../mobile/src/lib/receipt-html';
    `, resolveDir: resolve('.') },
    tsconfig: 'tsconfig.app.json', bundle: true, format: 'iife', globalName: 'receipts', write: false,
  });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  if (qaDirectory) await mkdir(qaDirectory, { recursive: true });
});
after(async () => { await browser?.close(); });

for (const [scenario, receipt] of [['reservation', reservation], ['settled', serviceReceipt()], ['zero-tax', serviceReceipt(1, 0, 'exclusive')], ['multipage', serviceReceipt(24)]]) {
  test(`${scenario} uses the same issued rows in web, mobile and PDF`, async () => {
    const docs = await page.evaluate(async ({ r, logo }) => {
      const web = receipts.officialReceiptFromCustomerPayment(r);
      const pdf = await receipts.createDetailedReceiptPdfBlob(web);
      return { web: receipts.buildDetailedReceiptHtml(web), mobile: receipts.buildMobileReceiptHtml(r, logo),
        pdf: Array.from(new Uint8Array(await pdf.arrayBuffer())) };
    }, { r: receipt, logo: 'data:image/png;base64,' + logo.toString('base64') });
    const exported = Buffer.from(docs.pdf);
    const pdfText = exported.toString('latin1').replace(/\\([()])/g, '$1');
    const document = await browser.newPage({ viewport: { width: 375, height: 810 } });
    try {
      let webRows;
      for (const platform of ['web', 'mobile']) {
        await document.route('**/images/*.png', route => route.fulfill({ contentType: 'image/png', body: logo }));
        await document.setContent(docs[platform].replace('<head>', '<head><base href="http://receipt.test/">'));
        const rows = await document.locator('.summary-row').allTextContents();
        if (platform === 'web') {
          webRows = rows;
          assert.ok(await document.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        } else assert.deepEqual(rows, webRows);
        for (const { label, value } of receipt.summaryRows) {
          const amount = value.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          assert.ok(rows.some(row => row.includes(label) && row.includes('₱' + amount)), label);
          assert.ok(pdfText.includes(label), label);
          assert.ok(exported.includes(Buffer.from('PHP ' + amount)), amount);
        }
        assert.equal(await document.locator('tbody tr').count(), receipt.lineItems.length);
        if (receipt.invoiceNumber && receipt.invoiceNumber !== receipt.receiptNumber) {
          for (const reference of [receipt.invoiceNumber, receipt.receiptNumber]) {
            await document.getByText(reference, { exact: true }).waitFor();
            assert.ok(exported.includes(Buffer.from(reference)), reference);
          }
        }
        const printed = await document.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true });
        assert.ok(printed.length > 1000);
        if (qaDirectory) await writeFile(resolve(qaDirectory, scenario + '-' + platform + '-print.pdf'), printed);
      }
      if (qaDirectory) await writeFile(resolve(qaDirectory, scenario + '-download.pdf'), exported);
    } finally { await document.close(); }
  });
}
