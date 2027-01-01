import { useEffect, useRef, useState } from 'react';
import { Alert, BackHandler } from 'react-native';

import { FormPage } from '@/components/page';
import { Announcement, AppText, Button, ErrorText, Field } from '@/components/ui';
import { startDeleting } from '@/lib/delete-account';
import { usePairingStatus } from '@/state/pairing-status';
import { useSession } from '@/state/session';
import { useAction } from '@/state/use-action';

export default function DeleteAccount() {
  const { session, leaveForGood } = useSession();
  const { status } = usePairingStatus();
  // As it was before: the first step already unpairs them.
  const [partner] = useState(status?.pair?.partner.display_name);
  const [erase] = useState(() =>
    startDeleting((session.phase === 'signedIn' && session.email) || '')
  );
  const { busy, error, run } = useAction();
  const [password, setPassword] = useState('');
  useNoWayBack(busy);
  // The app can notice first that the account is gone. Then someone else may be here by the end.
  const isHere = useRef(false);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);

  function submit() {
    void run(async () => {
      const failure = await erase(password);
      if (!failure && isHere.current) await leaveForGood();
      return failure;
    });
  }

  function ask() {
    if (busy) return;
    Alert.alert('Delete everything?', "This can't be undone.", [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: submit },
    ]);
  }

  return (
    <FormPage title="Delete my account" fallback="/settings" hasBack={!busy}>
      <AppText>
        {'This deletes your name, pictures, moods, goals and notes, for good.' +
          (partner ? ` ${partner} keeps what they made, and you are unpaired.` : '')}
      </AppText>
      <Field
        label="Your password"
        value={password}
        onChangeText={setPassword}
        editable={!busy}
        secureTextEntry
        autoComplete="current-password"
        textContentType="password"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="done"
      />
      <ErrorText code={error} />
      <Announcement message={busy ? 'Deleting' : null} />
      {busy ? null : <Button kind="main" icon={null} title="Delete my account" onPress={ask} />}
    </FormPage>
  );
}

/** Android's Back does nothing while it is going on. */
function useNoWayBack(isNeeded: boolean) {
  useEffect(() => {
    if (!isNeeded) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => subscription.remove();
  }, [isNeeded]);
}
