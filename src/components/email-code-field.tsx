import type { Ref } from 'react';

import { Field, type FieldRef } from '@/components/ui';

type EmailCodeFieldProps = {
  value: string;
  onChangeText: (text: string) => void;
  onSubmitEditing: () => void;
  ref?: Ref<FieldRef>;
  returnKeyType?: 'go' | 'next';
};

/** For the code from an email, typed or pasted. */
export function EmailCodeField({ returnKeyType = 'go', ...props }: EmailCodeFieldProps) {
  return (
    <Field
      isSpaced
      // So that all of it is in view with the largest text too.
      maxFontSizeMultiplier={1.2}
      label="Code"
      keyboardType="number-pad"
      autoComplete="one-time-code"
      textContentType="oneTimeCode"
      autoCorrect={false}
      returnKeyType={returnKeyType}
      submitBehavior={returnKeyType === 'next' ? 'submit' : undefined}
      {...props}
    />
  );
}
