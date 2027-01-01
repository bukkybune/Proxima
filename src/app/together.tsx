import { DayForm } from '@/components/day-form';
import { untilToday } from '@/lib/calendar';
import { usePairingStatus } from '@/state/pairing-status';
import { useToday } from '@/state/today';

export default function TogetherPage() {
  const { status, store } = usePairingStatus();
  const today = useToday();
  const pair = status?.pair;
  if (!pair) return null;
  return (
    <DayForm
      // Another pair starts with its own.
      key={pair.paired_at}
      hasYears
      title="Days together"
      label="since"
      today={today}
      range={untilToday(today)}
      dayError="day_not_past"
      removing="Remove this day?"
      saved={pair.home.since}
      getNewest={() => store.getSnapshot().status?.pair?.home.since ?? null}
      onSave={(words, day, seen) => store.saveSince(words, day, seen, pair.paired_at)}
      onRemove={store.removeSince}
    />
  );
}
