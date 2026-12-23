import { ComingPage } from '@/components/coming-page';
import { NotesScene } from '@/components/drawing';
import { colors } from '@/components/theme';

export default function Notes() {
  return (
    <ComingPage
      title="Notes"
      line="Notes aren't here yet."
      lineTop={98}
      background={colors.onion}
      titleColor={colors.white}
      lineColor={colors.white}
      renderScene={(top) => <NotesScene top={top} />}
    />
  );
}
