import AsyncStorage from '@react-native-async-storage/async-storage';
import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Toast } from '@/components/ui/PremiumToast';
import type { BookingRecord } from '@/services/api/types';
import { pickCustomerRecentCompletedBooking } from '@/utils/customer-live-tracker-pick';

const dismissalKey = (customerId: string, bookingId: string) =>
  `@autospf_completion_dismissed_v1:${encodeURIComponent(customerId)}:${encodeURIComponent(bookingId)}`;

export function useCustomerCompletionSummary(
  customerId: string | undefined,
  bookings: BookingRecord[],
  enabled: boolean,
) {
  const queryClient = useQueryClient();
  const latest = enabled && customerId ? pickCustomerRecentCompletedBooking(bookings) : undefined;
  const bookingId = latest?.id || latest?._id;
  const storageKey = customerId && bookingId ? dismissalKey(customerId, bookingId) : null;
  const { data: dismissed, isLoading } = useQuery({
    queryKey: ['customer-completion-dismissal', storageKey],
    queryFn: storageKey ? async () => (await AsyncStorage.getItem(storageKey)) === '1' : skipToken,
    staleTime: Infinity,
    networkMode: 'always',
  });
  const { mutate, isPending } = useMutation({
    mutationFn: (key: string) => AsyncStorage.setItem(key, '1'),
    onSuccess: (_result, key) => {
      queryClient.setQueryData(['customer-completion-dismissal', key], true);
    },
    onError: () => Toast.show('Could not dismiss the service summary. Please try again.', 'error'),
    networkMode: 'always',
  });

  return {
    booking: dismissed === false ? latest : undefined,
    isLoading,
    isDismissing: isPending,
    dismiss: () => {
      if (storageKey && dismissed === false && !isPending) mutate(storageKey);
    },
  };
}
