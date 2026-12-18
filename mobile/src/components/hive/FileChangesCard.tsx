import { Pressable, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { shortFilePath, type CodexFileChange } from '../../codexSupervisor';
import { t } from '../../i18n';
import { box, themedStyles } from '../../theme';
import { ChevronIcon, FileIcon } from '../Icons';

const MAX_INLINE_FILES = 6;

function DiffGlyph({ color }: { color: string }) {
  return (
    <Svg width={box(16)} height={box(16)} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M7 5v10a3 3 0 0 0 3 3h2" />
      <Path d="M17 19V9a3 3 0 0 0-3-3h-2" />
      <Path d="M5 7l2-2 2 2" />
      <Path d="M15 17l2 2 2-2" />
    </Svg>
  );
}

export function FileChangesCard({
  changes,
  onOpenDiff,
}: {
  changes: CodexFileChange[];
  onOpenDiff: (initialIndex?: number) => void;
}) {
  const { styles, C } = useStyles();
  if (!changes.length) return null;

  const totalAdded = changes.reduce((sum, item) => sum + (item.added || 0), 0);
  const totalRemoved = changes.reduce((sum, item) => sum + (item.removed || 0), 0);
  const visible = changes.slice(0, MAX_INLINE_FILES);
  const hiddenCount = Math.max(0, changes.length - visible.length);

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <DiffGlyph color={C.text2} />
          <Text style={styles.title}>{t('改动了 {0} 个文件', { '0': String(changes.length) })}</Text>
        </View>
        <View style={styles.stats}>
          {totalAdded > 0 ? (
            <View style={styles.addedBadge}>
              <Text style={styles.added}>+{totalAdded}</Text>
            </View>
          ) : null}
          {totalRemoved > 0 ? (
            <View style={styles.removedBadge}>
              <Text style={styles.removed}>-{totalRemoved}</Text>
            </View>
          ) : null}
        </View>
      </View>

      <View style={styles.list}>
        {visible.map((file, index) => (
          <Pressable
            key={`${file.path}:${index}`}
            accessibilityRole="button"
            onPress={() => onOpenDiff(index)}
            style={({ pressed }) => [styles.fileRow, pressed && styles.pressed]}
          >
            <FileIcon size={14} color={C.text2} />
            <Text style={styles.filePath} numberOfLines={1} ellipsizeMode="middle">
              {shortFilePath(file.path)}
            </Text>
            <View style={styles.fileStats}>
              {file.added > 0 ? <Text style={styles.addedSm}>+{file.added}</Text> : null}
              {file.removed > 0 ? <Text style={styles.removedSm}>-{file.removed}</Text> : null}
            </View>
          </Pressable>
        ))}
        {hiddenCount > 0 ? (
          <Text style={styles.moreHint}>{t('还有 {0} 个改动文件…', { '0': String(hiddenCount) })}</Text>
        ) : null}
      </View>

      <View style={styles.divider} />
      <Pressable
        accessibilityRole="button"
        onPress={() => onOpenDiff(0)}
        style={({ pressed }) => [styles.footer, pressed && styles.pressed]}
      >
        <Text style={styles.footerText}>{t('查看改动')}</Text>
        <ChevronIcon size={14} color={C.text2} />
      </Pressable>
    </View>
  );
}

const useStyles = themedStyles(({ C, T }) => ({
  card: {
    backgroundColor: C.cardRaised,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.border,
    overflow: 'hidden',
    marginTop: 8,
    ...T.shadow.card,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 8,
    gap: 8,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flex: 1,
  },
  title: {
    color: C.text,
    fontSize: 13.5,
    fontWeight: '600',
  },
  stats: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  addedBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: '#10b9811a',
  },
  removedBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: '#ef44441a',
  },
  added: {
    color: C.green,
    fontSize: 11.5,
    fontWeight: '700',
  },
  removed: {
    color: C.red,
    fontSize: 11.5,
    fontWeight: '700',
  },
  list: {
    paddingHorizontal: 14,
    paddingBottom: 10,
    gap: 6,
  },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 3,
  },
  filePath: {
    flex: 1,
    color: C.text2,
    fontSize: 12,
  },
  fileStats: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  addedSm: {
    color: C.green,
    fontSize: 11.5,
    fontWeight: '600',
  },
  removedSm: {
    color: C.red,
    fontSize: 11.5,
    fontWeight: '600',
  },
  moreHint: {
    color: C.text3,
    fontSize: 11,
    paddingLeft: 22,
  },
  divider: {
    height: 1,
    backgroundColor: C.hairline,
    marginHorizontal: 14,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  footerText: {
    color: C.blue,
    fontSize: 13,
    fontWeight: '500',
  },
  pressed: {
    opacity: 0.65,
  },
}));
