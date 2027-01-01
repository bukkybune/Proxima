import * as api from '@/lib/goals';
import type { TodoWords } from '@/lib/goals';
import type { Reply } from '@/lib/rpc';
import type { GoalAction, Goals, Todo, TodoAction } from '@/types/goals';
import type { ErrorCode } from '@/types/pairing';

type GoalsSnapshot = {
  goals: Goals | null;
  /** The pair `goals` was asked for in. `theirs` belongs to nobody else. */
  pairedAt: string | null;
  /** Set only when there is nothing to show because the first load failed. */
  loadError: ErrorCode | null;
  /** A change or a load got no answer, and no goals have arrived since. */
  isUncertain: boolean;
  /** From the last time the app was open. */
  isKept: boolean;
};

type Handlers = { onSessionEnded: () => void; onUncertain: () => void };

const EMPTY: GoalsSnapshot = {
  goals: null,
  pairedAt: null,
  loadError: null,
  isUncertain: false,
  isKept: false,
};

/** After these, what is on the screen is no longer true. */
const OUT_OF_DATE: ErrorCode[] = ['gone', 'changed'];

/** One signed-in person's goals. A different person gets a new store, so nothing carries over. */
export class GoalsStore {
  private snapshot = EMPTY;
  private listeners = new Set<() => void>();
  private handlers: Handlers | null = null;
  private loading: Promise<void> | null = null;
  private changes: Promise<unknown> = Promise.resolve();
  private changesPending = 0;
  private changeCount = 0;
  /** As the last status said. */
  private pairedAt: string | null = null;
  /** Asked for while a change was running, or an answer that a change made too old. */
  private needsLoad = false;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.snapshot;

  start(handlers: Handlers) {
    this.handlers = handlers;
    return () => {
      this.handlers = null;
    };
  }

  /** Call after every status. Asks for the goals only if they changed. */
  sync(version: string, pairedAt: string | null) {
    const { goals, isUncertain } = this.snapshot;
    const isNewPair = pairedAt !== this.pairedAt;
    if (isNewPair) {
      this.pairedAt = pairedAt;
      // An answer to a load that is still on its way is about the last person.
      this.changeCount += 1;
    }
    if (goals?.version !== version || isUncertain || isNewPair) void this.load();
  }

  /** Without internet: what they saw last in this pair, or null. Asks for nothing. */
  showKept(goals: Goals | null, pairedAt: string | null) {
    if (this.snapshot.goals) return;
    this.pairedAt = pairedAt;
    if (goals) this.set({ goals, pairedAt, loadError: null, isKept: true });
    else this.set({ loadError: 'network' });
  }

  load = (): Promise<void> => {
    if (this.changesPending > 0) {
      this.needsLoad = true;
      return Promise.resolve();
    }
    this.loading ??= this.runLoad().finally(() => {
      this.loading = null;
      if (this.needsLoad && this.changesPending === 0) void this.load();
    });
    return this.loading;
  };

  /** After something changed elsewhere. An answer that is on its way was asked for before that. */
  loadNew = async (): Promise<void> => {
    this.changeCount += 1;
    await this.changes;
    if (this.loading) await this.loading;
    await this.load();
  };

  retry = (): Promise<void> => {
    this.set({ loadError: null });
    return this.load();
  };

  addList = (id: string, name: string) => this.change(() => api.addList(id, name));
  editList = (id: string, name: string) => this.change(() => api.editList(id, name));
  removeList = (id: string) => this.change(() => api.removeList(id));
  addGoal = (id: string, listId: string, title: string, pairedAt: string | null) =>
    this.change(() => api.addGoal(id, listId, title, pairedAt));
  saveGoal = (id: string, title: string, listId: string) =>
    this.change(() => api.saveGoal(id, title, listId));
  changeGoal = (id: string, action: GoalAction, pairedAt: string | null) =>
    this.change(() => api.changeGoal(id, action, pairedAt));
  /** Only without a goal does `pairedAt` say who will see it. */
  addTodo = (id: string, todo: TodoWords, goalId: string | null, pairedAt: string | null) =>
    this.change(() =>
      goalId ? api.addTodo(id, goalId, todo) : api.addWeekTodo(id, todo, pairedAt)
    );
  saveTodo = (id: string, todo: TodoWords, goalId: string | null) =>
    this.change(() => api.saveTodo(id, todo, goalId));
  removeTodo = (id: string) => this.change(() => api.removeTodo(id));
  suggest = (id: string, todo: TodoWords, goalId: string | null, pairedAt: string | null) =>
    this.change(() =>
      goalId ? api.suggestTodo(id, goalId, todo) : api.suggestWeekTodo(id, todo, pairedAt)
    );
  answer = (id: string, add: boolean) => this.change(() => api.answerSuggestion(id, add));

  /** `todo` as it is on the screen, so that nothing newer is answered by mistake. */
  move = ({ id, said_at }: Todo, action: TodoAction) =>
    this.change(() => api.moveTodo(id, action, said_at, null));

  /** `onAttached` runs before the new goals are on screen. */
  didIt = (
    id: string,
    path: string | null,
    isWanted: () => boolean = () => true,
    onAttached?: () => Promise<unknown>
  ) =>
    this.change(async () => {
      if (!isWanted()) return null;
      const reply = await api.moveTodo(id, 'did_it', null, path);
      // Without the copy, the picture is downloaded like any other.
      if (reply.ok && this.handlers) await onAttached?.().catch(() => {});
      return reply;
    });

  /** Does not hold anything up, because the goals stay the same. */
  startProof = async (todoId: string): Promise<Reply<{ path: string }>> => {
    const reply = await api.startProof(todoId);
    if (!reply.ok) this.noticeFailure(reply.error);
    if (this.needsLoad) void this.load();
    return reply;
  };

  private async runLoad() {
    this.needsLoad = false;
    const sentAt = this.changeCount;
    const reply = await api.getGoals();
    if (sentAt !== this.changeCount) this.needsLoad = true;
    else this.apply(reply);
  }

  /** One at a time. A request that returns null was not needed any more. */
  private change(request: () => Promise<api.GoalsReply | null>): Promise<ErrorCode | null> {
    this.changeCount += 1;
    this.changesPending += 1;
    const done = this.changes.then(async () => {
      // The person who asked for this may have left while it waited its turn.
      if (!this.handlers) return null;
      const { pairedAt } = this;
      const reply = await request();
      this.changesPending -= 1;
      const error = reply && !reply.ok ? reply.error : null;
      if (reply?.ok && pairedAt === this.pairedAt) this.apply(reply);
      else if (reply?.ok) this.needsLoad = true;
      if (error) this.noticeFailure(error);
      if (this.needsLoad && this.changesPending === 0 && !this.loading) void this.load();
      return error;
    });
    this.changes = done;
    return done;
  }

  private noticeFailure(error: ErrorCode) {
    if (error === 'not_signed_in') this.handlers?.onSessionEnded();
    if (OUT_OF_DATE.includes(error)) this.needsLoad = true;
    if (error === 'network') {
      this.set({ isUncertain: true });
      this.handlers?.onUncertain();
    }
  }

  private apply(reply: api.GoalsReply) {
    if (!this.handlers) return;
    if (reply.ok) {
      this.needsLoad = false;
      this.set({
        goals: reply.data,
        pairedAt: this.pairedAt,
        loadError: null,
        isUncertain: false,
        isKept: false,
      });
    } else if (reply.error === 'not_signed_in') {
      this.handlers.onSessionEnded();
    } else if (this.snapshot.goals) {
      // What is here may be old, so it is worth asking again.
      this.set({ isUncertain: true });
    } else {
      this.set({ loadError: reply.error });
    }
  }

  private set(part: Partial<GoalsSnapshot>) {
    this.snapshot = { ...this.snapshot, ...part };
    this.listeners.forEach((listener) => listener());
  }
}
