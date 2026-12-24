import { Alert } from 'react-native';

/** Asks before something is gone for good. */
export function confirmRemove(name: string, onRemove: () => void) {
  Alert.alert(`Remove ${name}?`, "This can't be undone.", [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Remove', style: 'destructive', onPress: onRemove },
  ]);
}
