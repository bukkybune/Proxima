import { HeaderScene, TALL_HEADER } from '@/components/drawing';
import { ComingPage } from '@/components/coming-page';
import { colors } from '@/components/theme';

export default function Goals() {
  return (
    <ComingPage
      title="Goals"
      line="Goals aren't here yet."
      lineTop={TALL_HEADER + 18}
      background={colors.page}
      titleColor={colors.white}
      lineColor={colors.ink}
      renderScene={(top) => <HeaderScene height={TALL_HEADER} top={top} />}
    />
  );
}
