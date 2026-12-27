/** This many rows above and below those on the screen have their pictures ready. */
const ROWS_READY = 4;
/** Before the list has said what is on the screen. */
const FIRST_ROWS = 8;

/**
 * Which rows of a long list are on or near the screen. Their paper is there long before, so a quick
 * scroll never shows nothing, but full pictures are heavy.
 */
export class NearRows {
  private keys: string[] = [];
  private visible: string[] = [];
  private near = new Set<string>();
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  has = (key: string) => this.near.has(key);

  setRows(keys: string[]) {
    this.keys = keys;
    this.update();
  }

  setVisible(keys: string[]) {
    this.visible = keys;
    this.update();
  }

  private update() {
    const places = this.visible.map((key) => this.keys.indexOf(key)).filter((place) => place >= 0);
    const [first, last] =
      places.length > 0 ? [Math.min(...places), Math.max(...places)] : [0, FIRST_ROWS - ROWS_READY];
    this.near = new Set(this.keys.slice(Math.max(0, first - ROWS_READY), last + ROWS_READY + 1));
    this.listeners.forEach((listener) => listener());
  }
}
