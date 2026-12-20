import Vehicle from '../models/vehicle.model.js';
import Order from '../models/order.model.js';
import Payment from '../models/payment.model.js';
import Scan from '../models/aiScan.model.js';
import Notification from '../models/notification.model.js';
import ChatMessage from '../models/chatMessage.model.js';
import { getDateAvailabilitySnapshot, getShopLocalClock } from './slot.service.js';
import { buildSpfPricingMatrix, formatCurrency, getVehicleLabel } from './chatbotKnowledge.service.js';
import { getVehiclePricingApiKey } from '../constants/pricingCategories.js';

const vehicleName = (v) => [v.year, v.make, v.model].filter(Boolean).join(' ');
const label = (value) => String(value).replaceAll('_', ' ');
const visibleOrders = (customer) => ({ customer, archived: { $ne: true } });
const garage = (customer) =>
  Vehicle.find({ customer })
    .sort({ createdAt: -1 })
    .select('year make model pricingCategory pricingCategoryNeedsReview vehicleType')
    .limit(6)
    .lean();

export async function welcomeActions(req, res, next) {
  if (req.user?.role !== 'customer') return res.status(403).json({ message: 'Sign in as a customer.' });
  try {
    const [vehicles, active, priorOrder, priorUserMessage] = await Promise.all([
      garage(req.user.id),
      Order.exists({
        ...visibleOrders(req.user.id),
        status: {
          $in: [
            'received',
            'in_progress',
            'ready_for_payment',
            'assigned',
            'queued',
            'confirmed',
            'approved',
          ],
        },
      }),
      Order.exists({ customer: req.user.id }),
      ChatMessage.exists({ userId: req.user.id, sender: 'user' }),
    ]);
    res.json({
      vehicle: vehicles.length === 1 ? vehicleName(vehicles[0]) : '',
      hasActiveVisit: !!active,
      isReturning: Boolean(vehicles.length > 0 || active || priorOrder || priorUserMessage),
    });
  } catch (error) {
    next(error);
  }
}

// Scope is taken exclusively from authenticated middleware. Neither model output
// nor client-supplied IDs can change it. Return only displayable data.
export async function customerAnswer({ text, user, session, language, activity, profile }) {
  const customer = user?.role === 'customer' ? user.id : null;
  const local = language !== 'english';
  const result = (type, reply, sales = false) => ({ type, reply, sales });
  const unavailable = () =>
    result(
      'account_help',
      local
        ? 'Hindi ko ma-verify ang record na ito. Puwedeng tumulong ang Sales.'
        : 'I couldn’t verify this record. Sales can help you check it.',
      true,
    );
  const signIn = () =>
    result(
      'account_help',
      local
        ? 'Mag-sign in muna para makita ang personal mong records.'
        : 'Please sign in to see your private records.',
    );
  const payment =
    /\b(reservation|nagbayad|bayad|payment|deposit|receipt|gcash)\b/i.test(text) &&
    /\b(my|ko|ako|nagbayad|confirmed|paid|pending|status|reflected|check|missing|verify|received|confirmation)\b/i.test(
      text,
    );
  const tracking =
    /\b(track(?:er|ing)?|ready na|pickup status|nasaan (?:na )?(?:ang|yung)|where is my (?:car|vehicle)|(?:car|vehicle|service|order|repair) status|ready for pick.?up)\b/i.test(
      text,
    );
  const booked =
    /\b(my (?:next |current |latest )?(?:booking|appointment|reservation)|(?:booking|appointment|reservation) (?:ko|details|status)|kailan (?:ang )?(?:schedule|appointment) ko)\b/i.test(
      text,
    );
  if (payment || booked || (tracking && customer)) {
    if (!customer) return signIn();
    activity?.(
      payment
        ? 'Checking your reservation payment…'
        : tracking
          ? 'Retrieving your service status…'
          : 'Checking your appointment details…',
    );
    const scope = visibleOrders(customer);
    const reference = text.match(/\bASPF-[A-Z0-9-]{4,60}\b/i)?.[0];
    if (reference) scope.bookingReference = reference.toUpperCase();
    else if (profile?.model) scope.vehicleModel = profile.model;
    const fields =
      'bookingReference bookingDate bookingTime vehicleYear vehicleMake vehicleModel serviceType serviceName status paymentStatus serviceTrackingStage liveTracking';
    const latest = (query) => Order.findOne(query).sort({ createdAt: -1, _id: -1 }).select(fields).lean();
    const order =
      (tracking &&
        !payment &&
        !reference &&
        (await latest({
          ...scope,
          status: {
            $in: [
              'received',
              'in_progress',
              'ready_for_payment',
              'assigned',
              'queued',
              'confirmed',
              'approved',
            ],
          },
        }))) ||
      (await latest(scope));
    if (!order) return unavailable();
    const name = [order.vehicleYear, order.vehicleMake, order.vehicleModel].filter(Boolean).join(' ');
    const title = [order.bookingReference, name, order.serviceName || order.serviceType]
      .filter(Boolean)
      .join(' · ');
    const lines = [
      title || 'Booking',
      [order.bookingDate, order.bookingTime].filter(Boolean).join(' · '),
      'Booking · ' + label(order.status),
    ];
    if (payment) {
      const fee = await Payment.findOne({ customer, order: order._id, transactionType: 'reservation_fee' })
        .sort({ createdAt: -1 })
        .select('status')
        .lean();
      lines.push(
        fee
          ? 'Reservation payment · ' + label(fee.status)
          : local
            ? 'Walang verified reservation payment na nakita.'
            : 'I couldn’t verify a reservation payment.',
      );
      if (order.paymentStatus) lines.push('Order payment · ' + label(order.paymentStatus));
      if (order.status === 'pending_confirmation')
        lines.push(
          local
            ? 'Kailangan pa ng review ng Sales bago ma-confirm ang booking mo.'
            : 'Sales still needs to review this booking before it can be confirmed.',
        );
      return result('reservation_status', lines.filter(Boolean).join('\n'), true);
    }
    if (
      tracking &&
      order.serviceTrackingStage &&
      !['cancelled', 'rejected', 'pending_confirmation', 'released', 'completed', 'paid'].includes(
        order.status,
      ) &&
      order.liveTracking?.customerVisible !== false &&
      order.liveTracking?.active !== false &&
      !order.liveTracking?.closedAt
    ) {
      lines.push(
        'Live stage · ' +
          label(
            order.serviceTrackingStage === 'ready_pickup' ? 'ready_for_pickup' : order.serviceTrackingStage,
          ),
      );
      if (order.serviceTrackingStage === 'quality_check')
        lines.push(
          local
            ? 'Sinusuri pa ang trabaho bago i-release ang sasakyan.'
            : 'The team is checking the work before release.',
        );
    }
    return result(tracking ? 'service_tracking' : 'appointment_details', lines.filter(Boolean).join('\n'));
  }
  if (
    /\b(my (?:garage|cars?|vehicles?|saved vehicles?|registered vehicles?)|garage ko|sasakyan ko sa garage|saved (?:cars?|vehicles?))\b/i.test(
      text,
    ) &&
    /garage|saved|registered|list|what (?:cars?|vehicles?)|show|which|information|details|info|vehicles\b|cars\b/i.test(
      text,
    )
  ) {
    if (!customer) return signIn();
    activity?.('Reviewing your vehicle information…');
    const cars = await garage(customer);
    return result(
      'garage',
      cars.length
        ? ['Your garage', ...cars.map((v) => '• ' + vehicleName(v))].join('\n')
        : 'I couldn’t find a vehicle saved in your garage.',
    );
  }
  if (/\b(my notifications|recent notifications|notifications ko|my latest update)\b/i.test(text)) {
    if (!customer) return signIn();
    activity?.('Checking your notifications…');
    const items = await Notification.find({ recipientUserId: customer, recipientRole: 'customer' })
      .sort({ createdAt: -1 })
      .limit(3)
      .select('title')
      .lean();
    return result(
      'notifications',
      items.length ? items.map((n) => '• ' + n.title).join('\n') : 'No recent personal notifications found.',
    );
  }
  if (/\b(my|last|previous|latest|existing)\b.*\b(scan|damage assessment)\b/i.test(text)) {
    if (!customer) return signIn();
    activity?.('Checking your assessment history…');
    const scan = await Scan.findOne({ customer, source: { $in: ['gpt4_vision', 'roboflow'] } })
      .sort({ createdAt: -1 })
      .select('summary')
      .lean();
    return scan?.summary
      ? result(
          'assessment',
          'Latest assessment\n' + scan.summary.slice(0, 500) + '\nA specialist can verify this in person.',
        )
      : unavailable();
  }
  if (/\b(scratches?|scratched|gasgas|dent|paint chips?|yupi)\b/i.test(text)) {
    return result(
      'damage_advice',
      local
        ? 'Kung mababaw ang gasgas, posibleng makatulong ang polishing. Kung malalim, kailangan muna ng inspeksyon.\n\nPuwede kang mag-share ng malinaw na litrato para sa Sales. Hindi sapat ang litrato para masigurong matatanggal ang damage.'
        : 'Surface scratches may improve with polishing. Deeper marks or dents need an in-person inspection.\n\nShare a clear photo with Sales for context. A photo alone can’t confirm the repair.',
    );
  }
  const dateReply =
    session.lastAnsweredIntent === 'availability_date' &&
    /^\s*(?:\d{4}-\d{2}-\d{2}|today|tomorrow|ngayon|bukas)\s*[.!]?$/i.test(text);
  if (dateReply || /\b(slots?|availability|available (?:appointments?|times?|schedules?))\b/i.test(text)) {
    const today = getShopLocalClock().date;
    const date =
      text.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0] ||
      (/today|ngayon/i.test(text)
        ? today
        : /tomorrow|bukas/i.test(text)
          ? getShopLocalClock(new Date(Date.now() + 86400000)).date
          : '');
    if (!date || date < today)
      return result(
        'availability_date',
        local
          ? 'Anong petsa? Puwede ang “bukas” o petsa sa YYYY-MM-DD format.'
          : 'Which date should I check? Try “tomorrow” or a date in YYYY-MM-DD format.',
      );
    activity?.('Checking available appointment times…');
    const snapshot = await getDateAvailabilitySnapshot(date);
    if (snapshot.errorCode === 'INVALID_DATE')
      return result('availability', 'Please check the date and use YYYY-MM-DD.');
    const times = snapshot.unavailable
      ? []
      : (snapshot.slots || []).filter((s) => s.status === 'AVAILABLE').map((s) => s.label || s.time);
    return result(
      'availability',
      times.length
        ? date + ' · Manila time\n' + times.join(' · ') + '\nAvailability can change until you book.'
        : 'I found no bookable times for ' + date + '. Try another date.',
    );
  }
  const pricing = /\b(prices?|pricing|magkano|presyo|estimate|how much|cost|rates?)\b/i.test(text);
  const estimateReply =
    session.lastAnsweredIntent === 'pricing_question' &&
    profile?.vehicleType &&
    text.length <= 100 &&
    !/\b(?:book|cancel|schedule|track|reschedule|wash|ppf|tint|wrap|payment)\b/i.test(text);
  if (
    estimateReply ||
    (pricing &&
      !/\b(ppf|tint|wrapping|repaint|list|menu|polish|wash)\b/i.test(text) &&
      /\b(spf|ceramic|coating|service estimate|packages?)\b/i.test(text))
  ) {
    let key = profile?.vehicleType || session.lastVehicleType;
    let name = profile?.label || session.lastVehicleLabel;
    if (!key && customer) {
      activity?.('Reviewing your vehicle information…');
      const cars = await garage(customer);
      if (cars.length === 1 && !cars[0].pricingCategoryNeedsReview) {
        key = getVehiclePricingApiKey(cars[0].pricingCategory || cars[0].vehicleType);
        name = vehicleName(cars[0]);
      }
    }
    if (!key)
      return result(
        'pricing_question',
        local
          ? 'Anong model o vehicle type ang gusto mong ipa-quote?'
          : 'What model or vehicle type should I use for the estimate?',
      );
    activity?.('Checking ceramic coating packages…');
    const packages = await buildSpfPricingMatrix();
    const prices = packages
      .filter((p) => p.byVehicle[key]?.base > 0)
      .map((p) => '• ' + p.name + ' · ' + formatCurrency(p.byVehicle[key].base));
    if (!prices.length) return unavailable();
    const vehicle = [profile?.model && text.match(/\b(?:19|20)\d\d\b/)?.[0], name || getVehicleLabel(key)]
      .filter(Boolean)
      .join(' ');
    return result(
      'package_options',
      [
        (local ? 'Para sa ' : 'Ceramic coating for ') + vehicle,
        prices.join('\n'),
        local
          ? 'Depende sa kondisyon ng pintura kung kailangan ng paint correction. May coating na ba ngayon?'
          : 'Paint condition affects whether correction is needed. Does your vehicle already have a coating?',
      ].join('\n\n'),
    );
  }
  return null;
}
