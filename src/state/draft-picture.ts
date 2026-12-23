import { useCallback, useEffect, useRef, useState } from 'react';

import { deleteDraft, saveDraft } from '@/lib/picture-draft';
import { pickPicture, type PictureSource } from '@/lib/pictures';
import type { PictureBytes } from '@/lib/temporary-files';
import type { ErrorCode } from '@/types/pairing';

export type Draft = { bytes: PictureBytes; uri: string };

/** A picture that was picked on this screen and not sent yet. It is deleted with the screen. */
export function useDraftPicture() {
  const [draft, setDraft] = useState<Draft | null>(null);

  /** True until the person leaves the screen. */
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);

  useEffect(() => {
    if (draft) return () => deleteDraft(draft.uri);
  }, [draft]);

  const pick = useCallback(async (source: PictureSource): Promise<ErrorCode | null> => {
    const picked = await pickPicture(source);
    if (!picked.ok) return picked.error;
    if (!picked.data || !isHere.current) return null;
    const uri = await saveDraft(picked.data);
    if (isHere.current) setDraft({ bytes: picked.data, uri });
    else deleteDraft(uri);
    return null;
  }, []);

  const clear = useCallback(() => setDraft(null), []);
  return { draft, pick, clear, isHere };
}
