// Jest takes one resolver. This runs Reanimated's, then hands over to React Native's.
const reactNative = require('@react-native/jest-preset/jest/resolver');
const reanimated = require('react-native-reanimated/jest/resolver');

module.exports = (request, options) =>
  reanimated(request, {
    ...options,
    defaultResolver: (path, next) =>
      reactNative(path, { ...next, defaultResolver: options.defaultResolver }),
  });
