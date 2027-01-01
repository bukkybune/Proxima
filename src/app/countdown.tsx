import { DayForm } from '@/components/day-form';
import { yearAhead } from '@/lib/calendar';
import { useOpened } from '@/state/home-extras';
import { usePairingStatus } from '@/state/pairing-status';
import { useToday } from '@/state/today';

export default function CountdownPage() {
  useOpened('countdown');
  const { status, store } = usePairingStatus();
  const today = useToday();
  const pair = status?.pair;
  if (!pair) return null;
  return (
    <DayForm
      // Another pair starts with its own.
      key={pair.paired_at}
      title="Count the days"
      label="till"
      today={today}
      range={yearAhead(today)}
      dayError="day_invalid"
      removing="Remove this countdown?"
      saved={pair.home.countdown}
      getNewest={() => store.getSnapshot().status?.pair?.home.countdown ?? null}
      onSave={(words, day, seen) => store.saveCountdown(words, day, seen, pair.paired_at)}
      onRemove={store.removeCountdown}
    />
  );
}
