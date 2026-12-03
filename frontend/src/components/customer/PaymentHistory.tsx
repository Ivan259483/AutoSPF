import type { Booking } from '@/types';
import { CustomerPaymentHistorySection } from './CustomerPaymentHistorySection';

// Keep the earlier component entry point on the customer-owned ledger and receipt API.
export function PaymentHistory(_props: { bookings: Booking[] }) {
    return <CustomerPaymentHistorySection />;
}
