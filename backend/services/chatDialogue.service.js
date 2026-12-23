import { conversationalText, isResumeRequest } from '../utils/chatTurn.utils.js';
import { formatCurrency } from './chatbotKnowledge.service.js';

const priceConcern = /\b(?:mahal(?: na mahal)?|ang taas ng presyo|di kaya ng budget|out of (?:my )?budget|(?:too|so|quite|pretty|a bit) (?:pricey|expensive|steep|much)|pricey|cant afford|over (?:my )?budget|budget is tight|kulang (?:ang )?budget|kapos|mas mura|cheaper|more affordable)\b/;
const hesitant = /\b(?:not (?:so )?sure|unsure|undecided|on the fence|hesita\w*|second thoughts|di pa (?:ako )?(?:sure|sigurado)|hindi (?:pa )?(?:ako )?(?:sure|sigurado)|nag ?aalangan|nagdadalawang isip|undecided pa|pinag iisipan ko)\b/;
const frustrated = /\b(?:frustrat\w*|this is annoying|you keep repeating|not helpful|already told you|i already said|paulit ulit|ulit ka nang ulit|nakaka(?:inis|pagod|bwisit)|naiinis|sinabi ko na|di mo (?:ako )?naiintindihan)\b/;
const specificRequest = /\b(?:how much|magkano|where|when|what|paano|saan|kailan|why|bakit|book|track|appointment|contact|discount|promo|installment|payment|warranty|refund|human|sales|agent|tao|staff|manager|available|slot|compare)\b/;

// Require explicit budget language, or a short monetary reply in an existing pricing conversation.
// In particular, never treat a model year, phone, appointment code or package number as a budget.
export function readBudget(message, session) {
  if (/@|\bASPF-|\b(?:ref(?:erence)?|mobile|phone|otp|pin|password|deposit|paid|nagbayad)\b/i.test(message)) return null;
  if (/(?:\+?63|0)[ -]?9\d{2}[ -]?\d{3}[ -]?\d{4}\b/.test(message)) return null;
  const budget = /\b(?:budget|badyet|kaya ko|hanggang|willing to spend|afford|up to|under|below|maximum|max)\b/i.test(message);
  const inPricing = ['budget_question', 'pricing_question', 'package_options', 'pricing'].includes(session.lastAnsweredIntent);
  if (!budget && !inPricing) return null;
  const amount = /(?:^|\s)(?:(?:₱|php|p)\s*)?([1-9]\d{0,2}(?:,\d{3})+|[1-9]\d{0,5}(?:\.\d+)?)\s*(k|thousand|libo)?\b/gi;
  // A range describes a ceiling. Don't mistake the lower bound for the maximum.
  const range = message.match(/\b(\d+(?:,\d{3})*)\s*(k|thousand|libo)?\s*(?:[-–]|to|and|hanggang)\s*(?:₱|php|p)?\s*(\d+(?:,\d{3})*)\s*(k|thousand|libo)?\b/i);
  if (range && (budget || range[4]) && !/\bspf\s*$/i.test(message.slice(0, range.index))) {
    const upper = Number(range[3].replaceAll(',', '')) * (range[4] ? 1000 : 1);
    if (upper >= 100 && upper <= 999999 && (range[4] || upper < 1900 || upper > 2100)) return upper;
  }
  for (const match of message.matchAll(amount)) {
    if (/\bspf\s*$/i.test(message.slice(0, match.index))) continue;
    const value = Number(match[1].replaceAll(',', '')) * (match[2] ? 1000 : 1);
    if (!Number.isSafeInteger(value) || value < 100 || value > 999999) continue;
    if (!match[2] && value >= 1900 && value <= 2100 && !/(₱|php|,)/i.test(match[0])) continue;
    if (!budget) {
      const rest = conversationalText(message.replace(match[0], ' '));
      if (!/^(?:(?:around|about|maybe|mga|siguro|po|lang|only|pesos|sana|kaya|ko|na)\s*)*$/.test(rest)) continue;
      if (!match[2] && !/[₱p,]/i.test(match[0]) && session.lastAnsweredIntent !== 'budget_question') continue;
    }
    return value;
  }
  return null;
}

export function dialogueIntent(message) {
  const text = conversationalText(message);
  if (isResumeRequest(message)) return 'resume';
  if (/\b(?:what (?:did i ask|were we discussing|was my (?:last )?question)|remind me what|ano (?:ulit )?(?:ang |yung )?(?:tanong ko|pinag usapan natin))\b/.test(text)) return 'recap';
  if (/\b(?:what (?:was|is) my budget|ano (?:ulit )?(?:ang |yung )?(?:budget|badyet) ko)\b/.test(text)) return 'recall_budget';
  if (/\b(?:which package did i (?:pick|choose|select)|ano (?:ulit )?(?:ang |yung )?(?:pinili ko|package ko))\b/.test(text)) return 'recall_package';
  if (/\b(?:balik (?:tayo )?(?:sa )?|back to |resume |continue )(?:the |our |yung )?(?:registration|sign up|account setup)\b/.test(text)) return 'resume_registration';
  if (specificRequest.test(text)) return null;
  if (frustrated.test(text)) return 'frustration';
  if (priceConcern.test(text)) return 'price_concern';
  if (hesitant.test(text)) return 'hesitation';
  if (/^(?:ill (?:take|go with|choose)|i (?:choose|prefer|want)|lets go with|gusto ko|pipiliin ko|pili ko|sa akin|yung|ung)?\s*spf (?:80|89|99|101)(?: na lang| na| po)?$/.test(text)) return 'selection';
  return null;
}

export function empathyReplies(intent, session, language) {
  const en = language === 'english';
  const vehicle = session.lastVehicleLabel;
  const selected = session.selectedPackage || session.lastPackageInterest;
  const service = session.lastServiceInterest;
  const subject = service === 'SPF Ceramic Coating' ? 'ceramic coating' : service;
  const topic = [subject, vehicle].filter(Boolean).join(en ? ' for your ' : ' para sa ');
  switch (intent) {
    case 'frustration':
      return en
        ? ['I’m sorry this has been frustrating. I’ll use what you’ve already shared.', 'I hear you. I’ll keep it brief.']
        : ['Pasensya na po. Gagamitin ko na ang mga sinabi mo para hindi ka na mag-ulit.', 'Naiintindihan ko. Didiretso na ako sa sagot.'];
    case 'hesitation':
      return en
        ? ['It’s fine to take some time. There’s no need to decide now.', 'No rush. We can compare the options when you’re ready.']
        : ['Okay lang pag-isipan muna. Hindi mo kailangang magdesisyon ngayon.', 'Sige po, balikan natin kapag handa ka na.'];
    case 'price_concern':
      if (session.budgetPHP) return en
        ? ['I understand. I’ll keep your ' + formatCurrency(session.budgetPHP) + ' budget in mind.', 'No rush. We can revisit the options later.']
        : ['Naiintindihan ko. Tatandaan ko ang budget mong ' + formatCurrency(session.budgetPHP) + '.', 'Walang problema, puwede nating balikan mamaya.'];
      if (en) return [
        'I understand.' + (topic ? ' ' + topic[0].toUpperCase() + topic.slice(1) + ' can be a big expense.' : '') + ' What budget would feel comfortable?',
        'We can compare lower-priced options whenever you’re ready.',
      ];
      return [
        (subject ? 'Malaking gastos din talaga ang ' + subject + '.' : 'Naiintindihan ko, malaking gastos din iyan.') +
          (language === 'taglish' ? ' May budget ka bang in mind?' : ' Magkano ang pasok sa budget mo?'),
        'Puwede nating ikumpara ang mas abot-kayang mga opsyon.',
      ];
    case 'recall_budget':
      return [session.budgetPHP
        ? (en ? 'You mentioned a budget of ' : 'Ang nabanggit mong budget ay ') + formatCurrency(session.budgetPHP) + '.'
        : (en ? 'You haven’t shared a budget in this chat yet.' : 'Wala ka pang nabanggit na budget sa usapang ito.')];
    case 'selection':
    case 'recall_package':
      return [selected
        ? (en ? 'You mentioned ' : 'Ang nabanggit mo ay ') + selected + (vehicle ? (en ? ' for your ' : ' para sa ') + vehicle : '') + '.'
        : (en ? 'You haven’t named a package in this chat yet.' : 'Wala ka pang nabanggit na package dito.')];
    case 'recap':
      return [session.lastQuestionTopic
        ? (en ? 'You asked about ' : 'Ang tanong mo ay tungkol sa ') + session.lastQuestionTopic + '.'
        : (en ? 'I don’t see an earlier question in this chat.' : 'Wala pa akong nakikitang naunang tanong dito.')];
    default:
      return null;
  }
}

// Store a safe subject, never raw questions that might contain private identifiers.
export function questionTopic(intent, session) {
  const topics = {
    tracker: 'vehicle tracking', availability_date: 'appointment availability', availability: 'appointment availability',
    hours: 'studio hours', location: 'our location', contact: 'studio contact details', booking: 'booking a service',
    services: 'the services we offer', quote: 'a custom quote', inclusions: 'package inclusions',
    policy: 'shop policies', service_info: session.lastServiceInterest,
  };
  if (['pricing_question', 'package_options', 'pricing', 'package_comparison'].includes(intent)) {
    return [session.lastServiceInterest || 'SPF', 'pricing', session.lastVehicleLabel && 'for ' + session.lastVehicleLabel].filter(Boolean).join(' ');
  }
  return topics[intent];
}
