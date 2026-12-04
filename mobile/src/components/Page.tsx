import { t, useTranslation } from "../i18n";
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BackIcon } from './Icons';
import { useAppNavigation } from '../nav';
import { themedStyles } from '../theme';

/**
 * A page pushed from the settings: the way back, its name, and nothing else
 * above the content.
 */
export function Page({
  title,
  children,
  right,
  immersive = false,
}: {
  title: string;
  children: ReactNode;
  right?: ReactNode;
  immersive?: boolean;
}) {
  const { styles } = useStyles();
  useTranslation();
  const insets = useSafeAreaInsets();
  const navigation = useAppNavigation();

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      {!immersive ? <View style={styles.nav}>
        <Pressable
          style={({ pressed }) => [styles.navIcon, pressed && styles.navPressed]}
          onPress={() => navigation.goBack()}
          accessibilityLabel={t("返回")}
        >
          <BackIcon size={17} />
        </Pressable>
        <Text numberOfLines={1} style={styles.title}>{title}</Text>
        <View style={styles.right}>{right}</View>
      </View> : null}
      {children}
    </View>
  );
}

const useStyles = themedStyles(({ C }) => ({
  root: { flex: 1, backgroundColor: C.bg },
  nav: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  navIcon: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 19,
    backgroundColor: C.cardRaised,
    borderWidth: 1,
    borderColor: C.hairline,
    shadowColor: '#0f172a',
    shadowOpacity: 0.05,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  navPressed: { opacity: 0.72, transform: [{ scale: 0.95 }] },
  title: { flex: 1, textAlign: 'center', color: C.text, fontSize: 16, fontWeight: '600', letterSpacing: -0.2 },
  right: { width: 38, alignItems: 'flex-end' },
}));
