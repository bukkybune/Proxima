module.exports = {
  // App tests open the whole app, and a busy machine needs more than the usual 5 seconds. Jest only
  // reads this here, not for one project.
  testTimeout: 30_000,
  projects: [
    {
      displayName: 'app',
      preset: 'jest-expo',
      setupFiles: ['<rootDir>/jest/setup-app.js'],
      resolver: '<rootDir>/jest/resolver.js',
      testMatch: ['<rootDir>/src/**/*.test.{ts,tsx}'],
      moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
    },
    {
      displayName: 'db',
      testEnvironment: 'node',
      testMatch: ['<rootDir>/supabase/tests/**/*.test.ts'],
      transform: { '\\.ts$': ['babel-jest', { presets: ['babel-preset-expo'] }] },
    },
  ],
};
