// Shared contract types for the home screen widget. Owned by the architect: see docs/widget.md.

/** The same name is in app.json. Android knows the widget by it, so it must never change. */
export const WIDGET_NAME = 'Hearts';

/** What is in one heart. */
export type WidgetPerson = {
  /** The picture's path, as in the status. */
  picture: string | null;
  mood: string | null;
};

/**
 * What the widget shows, kept at pictures/{user id}/widget.json so that it goes wherever the pictures
 * go. Nothing in it that is not on Home.
 */
export type WidgetState = {
  paired_at: string | null;
  me: WidgetPerson;
  /** null when not paired. */
  them: WidgetPerson | null;
  /** As in `pair.home`. */
  distance_km: number | null;
};
