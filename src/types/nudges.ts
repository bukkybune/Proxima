// Shared contract types for nudges and notifications. Owned by the architect: see docs/nudges.md.

export type NudgeKind = 'thinking' | 'did_it';

export type NudgeErrorCode = 'nudge_limit' | 'phone_not_saved';

/** In the status, as `pair.nudges`. Nothing here says whether a nudge was seen or arrived. */
export type Nudges = {
  /** When the caller sent each one, until it can be sent again. Then null. */
  sent: Record<NudgeKind, string | null>;
  /** From the other person and not looked at yet, newest first, each kind once, from the last 24 hours. */
  got: { kind: NudgeKind; sent_at: string }[];
};

export const NUDGES: Record<NudgeKind, { emoji: string; words: string }> = {
  thinking: { emoji: '💭', words: 'Thinking of you' },
  did_it: { emoji: '👀', words: 'Did you do it?' },
};

/** Android's own settings can switch these apart. The database puts one of the two in every notification. */
export const CHANNELS = { nudges: 'Nudges', news: 'Notes, pictures and to-dos' } as const;

/** What a tap on a notification may open, from its `data.to`. Anything else opens Home. */
export const NOTIFICATION_PAGES = {
  them: '/picture/them',
  notes: '/notes',
  goals: '/goals',
  question: '/question',
  home: '/home',
} as const;
