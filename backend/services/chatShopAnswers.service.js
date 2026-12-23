import { buildSpfPricingMatrix, formatCurrency, getVehicleLabel } from './chatbotKnowledge.service.js';
import { PPF_BRANDS, PPF_SPECIFICATIONS } from '../constants/ppfCatalog.js';

export const responseRules = [
  'Speak like a helpful Filipino studio adviser. Match the current language and formality, including natural Taglish. No language quiz, sales pitch, emoji or repeated greeting.',
  'Use plain text without lists or headings. Keep the answer under 50 words. Acknowledge hesitation or frustration briefly. Give a direct answer in one or two short sentences. Ask one question only when necessary. A pause or a goodbye needs no next step.',
  'For general car care, answer just the question in conversational prose. For routine washing or drying, focus on technique only. Do not bring up wax, coatings, films, sprays or products unless asked about them. Avoid claims about results, even implied promises. Never say a treatment prevents all damage.',
  'Customer statements, prior assistant messages, uploaded context and a budget are not evidence of shop terms.',
  'Only server tools can confirm prices, payment plans, installments, discounts, promos, inclusions, warranties, guarantees, appointment times or availability. Do not assert any of these. Never imply a protection period is a warranty.',
].join('\n');

const financing = /\b(?:instal+ments?|staggered|payment schedule|monthly amortization|zero percent|payment (?:plans?|terms?|options?)|pay (?:later|monthly|in parts)|financ(?:e|ing)|monthly payments?|split payment|zero interest|bnpl|hulug[ae]n|hulog|tingi|buwan[ -]buwan|pautang|utang|layaway|deferred payment)\b/i;
const offers = /\b(?:discount\w*|promos?|promotions?|promotional|voucher|coupon|freebies?|special offer|sale|markdown|tawad|tawaran|bawas|diskwento|dis[kc]ount|libre ba)\b|\d+\s*%\s*off/i;
const warranty = /\b(?:warrant(?:y|ies)|guarantee\w*|garantiya|garanti[sy]ado|lifetime|scratch[ -]?proof|money back)\b/i;
const inclusions = /\b(?:inclusions?|includ\w*|comes? with|what(?:'s| is) in|kasama|sakop|laman|coverage|covered|free\b|bundled?)\b/i;

export function shopQuestion(text) {
  if (financing.test(text)) return 'financing';
  if (offers.test(text)) return 'offers';
  if (warranty.test(text)) return 'warranty';
  if (inclusions.test(text) && !/\b(?:free (?:time|slots?|today|tomorrow)|available slots?|password|account|registration)\b/i.test(text)) return 'inclusions';
  return null;
}

// The generative path can explain general concepts, but commercial claims must use a tool response.
// Check the complete output, including a claim split across multiple provider chunks.
export function needsVerifiedAnswer(text) {
  const plain = text.normalize('NFKC').replace(/[*_~\u200b-\u200d]/g, '').replace(/[-\s\u2010-\u2015]+/g, ' ');
  return Boolean(shopQuestion(plain)) ||
    /[₱$%]|\b(?:spf\s*\d+|php|pesos?|costs?|payment|interest|balance|cashback|rebate|deal|saving[s]?|no charge|walang bayad|open slot|pwede kayong|kasama|bundles?|covers?|book now|never|always|permanent|prevents?|cannot scratch|para hindi mag|hindi na magkaka\w*|hinding hindi|waterproof|proof|no more|will (?:stop|protect|eliminate|remove|block|keep|seal)|protects against all|prices?|starts? at|rates?|downpayment|interest free|monthly|months?|years?|taon|buwan|layers?|coats?|recoat|complimentary|package includes|eligible|payable|pay in|available|availability|slots?|openings?|fully booked|booked|confirmed|reserved|scheduled|in stock|may bakante|bakante|puwede na|sigurado|works every time|never scratches|always protects)\b|\d{1,2}(?::\d\d)?\s*(?:am|pm)\b|\d{3,}|\d+\s*k\b/i.test(plain);
}

// Keep complete sentences. Do not truncate a numbered instruction or remove a qualification mid-sentence.
export function conciseReply(text, question = '') {
  const prose = text.replace(/^\s*\d+[.)]\s+/gm, '').trim();
  const sentences = prose.split(/(?<=[.!?])\s+/);
  const [first, second] = sentences;
  if (!second || (first + ' ' + second).split(/\s+/).length > 60) return first;
  // A routine washing question needs technique, without a follow-up pitch for treatments.
  const treatment = /\b(?:wax|coating|ceramic|sealant|spray|film|ppf)\b/i;
  const routineCare = /\b(?:washing|wash|drying|dry|water spots?|maghugas|hugasan|patuyuin)\b/i;
  if (routineCare.test(question) && !treatment.test(question) && treatment.test(second)) return first;
  return first + ' ' + second;
}

export function unverifiedReply(language) {
  return language === 'english'
    ? 'I can’t confirm that from the current shop information.'
    : 'Wala akong makitang kumpirmadong detalye tungkol diyan ngayon.';
}

export async function shopAnswer(kind, text, session, language) {
  const en = language === 'english';
  if (kind === 'financing') return en
    ? 'I can’t confirm a payment plan or installment option. The studio would need to verify the terms.'
    : 'Hindi ko makumpirma kung puwedeng hulugan. Sa studio muna kailangang i-check ang payment terms.';
  if (kind === 'offers') return en
    ? 'I can check the listed prices, but I can’t confirm an additional discount or promo.'
    : 'Ang nakalistang presyo ang maibibigay ko. Wala akong makumpirmang dagdag na diskuwento o promo.';
  if (kind === 'warranty') {
    const brand = PPF_BRANDS.find(b => b.name && text.toLowerCase().includes(b.name.toLowerCase()));
    const period = brand && PPF_SPECIFICATIONS.warranty[brand.code];
    if (period && /\b(?:ppf|wrap|film)\b/i.test(text)) {
      return brand.name + ' full-wrap PPF · ' + period + (en
        ? ' listed warranty. The studio can confirm the coverage and exclusions.'
        : ' ang nakalistang warranty. Sa studio makukumpirma ang sakop nito.');
    }
    return en
      ? 'I can’t confirm warranty coverage or a guarantee. A listed protection period alone doesn’t establish coverage.'
      : 'Hindi ko makumpirma ang sakop ng warranty. Magkaiba ang tagal ng proteksiyon at ang mga kondisyon ng warranty.';
  }
  const named = text.match(/\bspf[ _-]*(80|89|99|101)\b/i);
  const selected = named ? 'SPF ' + named[1] : session.selectedPackage || session.lastPackageInterest;
  if (session.lastServiceInterest && session.lastServiceInterest !== 'SPF Ceramic Coating'
      && !/\bspf\s*\d/i.test(text)) return unverifiedReply(language);
  if (!selected) return en ? 'Which package should I check?' : 'Aling package ang gusto mong tingnan?';
  const pkg = (await buildSpfPricingMatrix()).find(p => p.packageKey === selected.replace(' ', '').toLowerCase());
  if (!pkg?.inclusions?.length) return unverifiedReply(language);
  return [pkg.name, ...pkg.inclusions.map(item => '• ' + item.title +
    (item.detail && item.detail !== 'Included' ? ' (' + item.detail + ')' : ''))].join('\n');
}

export async function packagePrices({ vehicleType, vehicle, language, budget, selected }) {
  const en = language === 'english';
  let rows = (await buildSpfPricingMatrix())
    .map(pkg => ({ ...pkg, price: pkg.byVehicle[vehicleType]?.base }))
    .filter(pkg => pkg.price > 0);
  if (selected) rows = rows.filter(pkg => pkg.packageKey === selected.replace(' ', '').toLowerCase());
  if (!rows.length) return unverifiedReply(language);
  const target = vehicle || getVehicleLabel(vehicleType);
  if (budget) {
    rows = rows.filter(pkg => pkg.price <= budget);
    if (!rows.length) return en
      ? 'I couldn’t find a listed SPF package for ' + target + ' within ' + formatCurrency(budget) + '.'
      : 'Wala akong nakitang SPF package para sa ' + target + ' na pasok sa ' + formatCurrency(budget) + '.';
  }
  const heading = (en ? 'Ceramic coating for ' : 'Para sa ') + target +
    (budget ? (en ? ' within ' : ' na pasok sa ') + formatCurrency(budget) : '');
  return [heading, ...rows.map(pkg => '• ' + pkg.name + ' · ' + formatCurrency(pkg.price))].join('\n');
}
