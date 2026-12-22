import { AppState, type AppStateStatus } from 'react-native';

const mockAuth = { startAutoRefresh: jest.fn(), stopAutoRefresh: jest.fn() };
const mockCreateClient = jest.fn((..._args: unknown[]) => ({ auth: mockAuth }));
jest.mock('@supabase/supabase-js', () => ({ createClient: mockCreateClient }));
jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock')
);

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
