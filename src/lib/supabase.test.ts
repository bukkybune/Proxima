import { AppState, type AppStateStatus } from 'react-native';

const mockAuth = { startAutoRefresh: jest.fn(), stopAutoRefresh: jest.fn() };
const mockCreateClient = jest.fn((..._args: unknown[]) => ({ auth: mockAuth }));
jest.mock('@supabase/supabase-js', () => ({ createClient: mockCreateClient }));

const env = { ...process.env };

function load(url: string, key: string) {
  process.env.EXPO_PUBLIC_SUPABASE_URL = url;
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = key;
  const listen = jest.spyOn(AppState, 'addEventListener').mockClear();
  let loaded!: typeof import('@/lib/supabase');
  jest.isolateModules(() => {
    loaded = jest.requireActual('@/lib/supabase');
  });
  return { ...loaded, listen };
}

beforeEach(() => jest.clearAllMocks());
afterAll(() => {
  process.env = env;
});

it('keeps the session and refreshes it only in the foreground', () => {
  const { isConfigured, listen } = load('https://example.supabase.co', 'key');
  expect(isConfigured).toBe(true);
  expect(mockCreateClient).toHaveBeenCalledWith(
    'https://example.supabase.co',
    'key',
    expect.objectContaining({
      auth: expect.objectContaining({
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storage: expect.objectContaining({ getItem: expect.any(Function) }),
      }),
    })
  );
  const listener = listen.mock.calls[0][1] as (state: AppStateStatus) => void;
  listener('background');
  expect(mockAuth.stopAutoRefresh).toHaveBeenCalledTimes(1);
  listener('active');
  expect(mockAuth.startAutoRefresh).toHaveBeenCalledTimes(1);
});

it.each([
  ['', 'key'],
  ['https://example.supabase.co', ''],
])('is not configured with url %j and key %j, and does not throw', (url, key) => {
  expect(load(url, key).isConfigured).toBe(false);
  expect(mockCreateClient).toHaveBeenCalledWith('http://localhost', 'not-configured', expect.anything());
});

describe('a request that stalls', () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.useRealTimers();
    globalThis.fetch = realFetch;
  });

  function clientFetch(): typeof fetch {
    load('https://example.supabase.co', 'key');
    const options = mockCreateClient.mock.calls[0][2] as { global: { fetch: typeof fetch } };
    return options.global.fetch;
  }

  const never = () => new Promise<never>(() => {});
  it.each([
    ['before the headers', never],
    ['in the body', async () => ({ status: 200, headers: new Headers(), text: never })],
  ])('%s is given up after 15 seconds', async (_where, reply) => {
    globalThis.fetch = jest.fn(reply) as unknown as typeof fetch;
    const failure = jest.fn();
    clientFetch()('https://example.supabase.co').catch(failure);
    await jest.advanceTimersByTimeAsync(14_999);
    expect(failure).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(failure).toHaveBeenCalled();
    const { signal } = jest.mocked(globalThis.fetch).mock.calls[0][1]!;
    expect(signal?.aborted).toBe(true);
  });

  it('has 60 seconds when it is a picture', async () => {
    globalThis.fetch = jest.fn(never);
    const failure = jest.fn();
    clientFetch()('https://example.supabase.co/storage/v1/object/pictures/a.jpg').catch(failure);
    await jest.advanceTimersByTimeAsync(59_999);
    expect(failure).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(failure).toHaveBeenCalled();
  });

  it('passes on the status, headers and body otherwise, and leaves no timer', async () => {
    const answer = new Response('{"a":1}', { status: 422, headers: { 'x-test': 'yes' } });
    globalThis.fetch = jest.fn(async () => answer);
    const response = await clientFetch()('https://example.supabase.co');
    expect(response.status).toBe(422);
    expect(response.headers.get('x-test')).toBe('yes');
    expect(await response.json()).toEqual({ a: 1 });
    expect(jest.getTimerCount()).toBe(0);
    globalThis.fetch = jest.fn(async () => new Response(null, { status: 204 }));
    expect((await clientFetch()('https://example.supabase.co')).status).toBe(204);
  });
});
