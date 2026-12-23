import { ComingPage } from '@/components/coming-page';
import { MemoriesScene } from '@/components/drawing';
import { colors } from '@/components/theme';

export default function Memories() {
  return (
    <ComingPage
      title="Memories"
      line="Memories aren't here yet."
      lineTop={98}
      background={colors.memories}
      titleColor={colors.ink}
      lineColor={colors.ink}
      isLong
      underline={colors.onion}
      renderScene={(top) => <MemoriesScene top={top} />}
    />
  );
}
