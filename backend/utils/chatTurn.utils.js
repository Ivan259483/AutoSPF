// Only consume whole conversational turns. A courtesy prefix must never swallow a question.
const normalize = (text) => text.toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\d]+/gu, ' ').trim();
const thanks = /\b(?:thanks?|thank you|thx|ty|salamat|thankyou)\b/;
const decline = new Set([
  'no', 'nope', 'no need', 'not now', 'not yet', 'not interested', 'never mind', 'nevermind',
  'forget it', 'maybe later', 'later', 'skip', 'pass', 'pass muna', 'im good', 'thats all',
  'wag na', 'wag muna', 'huwag na', 'huwag muna', 'ayoko', 'ayoko na', 'ayoko muna',
  'ayaw ko na', 'mamaya na', 'saka na', 'hindi na', 'di na', 'tama na', 'wag nalang', 'huwag nalang',
]);
const stop = /^(?:cancel|stop|end)(?: (?:my |the |this )?(?:it|that|this|tracking|tracker|registration|sign up|lookup|quote|request|handoff|chat|asking|muna))?$/;
const refusal = [
  /^(?:i )?(?:dont want to|wont|cant|would rather not|prefer not to|dont need to|will not) (?:give|provide|send|enter|share|disclose|continue|register|proceed|talk|connect)\b/,
  /^(?:dont|do not|stop) (?:ask|asking|call|contact|connect|transfer|collect)\b/,
  /^(?:ayoko|ayaw ko|di ko gusto|hindi ko gusto) (?:mag\w*|ibigay|i|ng)\b/,
  /^(?:hu)?wag (?:mo |na )?(?:akong |ako )?(?:tanungin|tawagan|i connect)\b/,
  /^no (?:sales|agent|calls|contact|phone|handoff|registration|more questions)$/,
];
const courtesy = /\b(?:ok(?:ay)?|alright|all right|noted|got it|understood|sure|sige|cge|salamat|thank you|thankyou|thanks?|thx|ty|so much|very much|maraming|po|opo|please|pls|lang)\b/g;
const bookingCancellation = /\b(?:cancel(?:lation|ing|ling)?|ipa ?cancel|kanselahin|i cancel) (?:my |the |a |an |this |our |ang |yung |po |ng |existing |current |next )*(?:booking|appointment|reservation|schedule)\b|\b(?:booking|appointment|reservation)\s+cancellation\b/;
const otherRequest = /\b(?:how much|magkano|price|pricing|services?|hours?|location|where|when|what|paano|saan|book|schedule|show me|tell me|instead)\b/;

// Limit colloquial substitutions to complete words, never rewrite saved messages or identifiers.
export function conversationalText(message) {
  return normalize(message)
    .replace(/\b(?:lng|langg+)\b/g, 'lang')
    .replace(/\b(?:mna|munaa+)\b/g, 'muna')
    .replace(/\b(?:w8|waitt+|weit)\b/g, 'wait')
    .replace(/\b(?:teka+|teka+h|teks? lang)\b/g, 'teka')
    .replace(/\b(?:sandale|sndali|sandali+)\b/g, 'sandali')
    .replace(/\b(?:slmt|salamt|salamatt+)\b/g, 'salamat')
    .replace(/\b(?:tnx|tysm|ty|thankss+)\b/g, 'thanks')
    .replace(/\b(?:mhl|mahal+)\b/g, 'mahal')
    .replace(/\b(?:muna lang|muna po|po muna)\b/g, 'muna')
    .replace(/\b(?:poh|pu)\b/g, 'po');
}

const pause = /^(?:(?:wait|sandali|teka|saglit|antay|hintay|hold on|hang on|brb|be right back|one (?:sec(?:ond)?|moment|min(?:ute)?)|just a (?:sec(?:ond)?|moment)|give me (?:a|one) (?:second|minute|moment)|ill be back|balikan (?:kita|ko kayo)|babalik ako|pag ?isipan ko|nag ?iisip ako|isipin ko|isip|let me (?:think(?: about it)?|check)|ill think (?:it over|about it)|i need (?:some )?time to think)(?: muna| sandali| saglit| later| mamaya| ulit)?)$/;
const concluded = /^(?:bye|goodbye|that is all|thats (?:it|all)(?: for now)?|all good|im all set|nothing else|yun lang|yan lang|iyon lang|hanggang dito na lang|solved na|ayos na|good night)$/;
const appreciation = /^(?:i (?:really )?appreciate (?:it|your help)|(?:thanks?|thank you) for (?:your|the) help|that (?:really )?helped|very helpful|ang laking tulong|laking tulong|salamat sa tulong|maraming salamat (?:sa tulong|sa inyo))$/;

export function isResumeRequest(message) {
  return /^(?:im back|i am back|back|resume|continue|lets (?:continue|resume)|tuloy(?: na| natin| na natin)?|ituloy(?: na| natin| na natin)?|balik na (?:ako|ko)|andito na ako|nandito na ako|where were we|san na tayo|saan na tayo)$/.test(
    conversationalText(message).replace(/\b(?:ok(?:ay)?|sige|po|please)\b/g, '').replace(/\s+/g, ' ').trim()
  );
}

export function classifyInterruption(message) {
  const text = conversationalText(message);
  if (!text) return null;
  if (bookingCancellation.test(text)) return 'booking_help';
  const simple = text.replace(/\b(?:please|pls|po|opo|ok(?:ay)?|sige)\b/g, '').replace(/\s+/g, ' ').trim();
  if (pause.test(simple.replace(/\b(?:lang|thanks|thank you|salamat)\b/g, '').replace(/\s+/g, ' ').trim())) return 'pause';
  if (concluded.test(simple.replace(/\b(?:thanks|thank you|salamat)\b/g, '').trim())) return 'conclusion';
  if (appreciation.test(simple)) return 'thanks';
  const rest = text.replace(courtesy, '').replace(/\s+/g, ' ').trim();
  if (decline.has(rest) || stop.test(rest) || (rest === 'na' && /^(?:ok(?:ay)?|sige)\b/.test(text))) return 'decline';
  if (refusal.some(pattern => pattern.test(rest)) && !otherRequest.test(rest)) return 'decline';
  if (rest) return null;
  if (thanks.test(text)) return 'thanks';
  return /\b(?:ok(?:ay)?|alright|all right|noted|got it|understood|sure|sige|cge|opo)\b/.test(text) ? 'acknowledge' : null;
}

export function interruptionReplies(kind, message, language, pinned = false) {
  const local = language !== 'english' || !pinned && /\b(?:po|opo|sige|cge|salamat|na|muna|ayoko|huwag|wag)\b/i.test(message);
  switch (kind) {
    case 'pause':
      if (language === 'taglish') return ['Sige po, take your time.', 'No rush po.'];
      return local ? ['Sige po, nandito lang ako.', 'Sige, walang problema.'] : ['Of course, take your time.', 'No rush.'];
    case 'conclusion':
      return local ? ['Salamat po. Ingat kayo!', 'Ingat po!'] : ['Glad I could help. Take care!', 'Have a good day!'];
    case 'booking_help':
      return local
        ? ['Wala akong binago sa booking mo. Makakatulong ang Sales kung gusto mong magpa-cancel.']
        : ['I haven’t changed your booking. Sales can help with a cancellation request.'];
    case 'decline':
      return local ? ['Sige po, dito muna tayo.', 'Walang problema po.'] : ['No problem. We can stop here.', 'Of course.'];
    case 'thanks':
      return local ? ['Walang anuman po!', 'Salamat din po!'] : ['You’re welcome!', 'Happy to help.'];
    default:
      return local ? ['Sige po.', 'Opo.'] : ['Got it.', 'Okay.'];
  }
}

// Route the new request without the abandoned task's keywords, but retain the original transcript.
export function latestRequest(message) {
  const split = message.match(/^(.+?)(?:[,!?.;]\s+|\s+(?:instead|but|pero)\s+)(.+)$/i);
  if (!split || classifyInterruption(message) || !classifyInterruption(split[1])) return message;
  return split[2].trim();
}

const reference = /\bASPF-\d{6}-[A-Z0-9]{4}\b/i;
const businessQuestion = /\b(?:magkano|how much|pricing|services|prices?|hours|appointment slots?|book (?:a|an)|schedule (?:a|an))\b/;
const referenceTerm = /\b(?:ref(?:erence)?|(?:booking|appointment) (?:code|number))\b/;
const question = /\b(?:what|whats|where|how|which|explain|ano|anong|saan|san|paano|nasaan)\b/;
const contextQuestion = /^(?:(?:what(?:s| is)|ano|anong)(?: po)? (?:that|it|this|yan|yun|iyon|ito|iyan)|(?:where|how) (?:do|can) i (?:find|get) (?:it|that)|(?:saan|san)(?: ko)?(?: po)? (?:makikita|mahahanap|kukunin)(?: yan| yun)?|explain(?: please)?)$/;
const missing = /\b(?:cant find|cannot find|dont have|do not have|lost|forgot|no ref(?:erence)?|wala|nawala|di ko makita|hindi ko makita)\b/;
const trackerRequest = /\b(?:track(?:er|ing)?|where is my (?:car|vehicle)|(?:order|car|vehicle|repair|service|pickup) status|nasaan (?:na )?(?:ang |yung )?(?:kotse|sasakyan)|(?:vehicle|car|service) progress)\b/;

export function classifyTrackerTurn(message, previousIntent) {
  const text = normalize(message);
  const waiting = ['tracker', 'tracker_paused'].includes(previousIntent);
  const mentionsReference = referenceTerm.test(text);
  const requestsTracking = trackerRequest.test(text) || text === 'status';
  const code = message.match(reference)?.[0].toUpperCase();

  if (businessQuestion.test(text) || /\b(?:payment|deposit|reservation fee|refund|bayad)\b/.test(text)) return null;
  if (!code && ((mentionsReference && question.test(text)) || (waiting && contextQuestion.test(text)))) {
    return { kind: 'explain' };
  }
  if ((waiting && /^(?:i dont know|idk|not sure|(?:hin)?di ko alam)$/.test(text)) ||
      ((mentionsReference || waiting) && missing.test(text) && !otherRequest.test(text))) {
    return { kind: 'missing' };
  }
  if (code && (requestsTracking || mentionsReference || /\bstatus\b/.test(text) || !otherRequest.test(text))) {
    return { kind: 'reference', code };
  }
  if (code) return null;
  // Never pass a malformed code to the signed-in lookup, which otherwise defaults to the latest vehicle.
  if (/\bASPF(?:-|\s?\d)/i.test(message) || text === 'aspf' ||
      (waiting && /^(?:\d{3,}|\d{6}-?[a-z\d]{2,8}|[a-z]{2,5}-\d{3,})$/i.test(message)) ||
      (mentionsReference && /\d/.test(text) && !otherRequest.test(text))) {
    return { kind: 'invalid' };
  }
  if (requestsTracking || (waiting && /^(?:try again|resume|continue|ituloy|tuloy na)$/.test(text))) {
    return { kind: 'prompt' };
  }
  return null;
}
