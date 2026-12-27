import { Alert } from 'react-native';

/** Asks before something is gone for good. `also` says what goes with it. */
export function confirmRemove(name: string, onRemove: () => void, also = '') {
  Alert.alert(`Remove ${name}?`, `${also}This can't be undone.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Remove', style: 'destructive', onPress: onRemove },
  ]);
}
