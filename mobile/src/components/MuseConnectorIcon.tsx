import { useEffect, useState } from 'react';
import { Image, Platform, Text, View } from 'react-native';
import Svg, { Circle, Line, Path, Polygon, Polyline, Rect, SvgUri, SvgXml } from 'react-native-svg';
import {
  decodeSvgDataUri,
  getMuseConnectorBrandStyle,
  isMuseSvgUrl,
} from '../museConnectorHelpers';
import { museNative, type MuseConnectorItem } from '../museNative';
import { themedStyles } from '../theme';

type MuseConnectorIconProps = {
  connector: Pick<MuseConnectorItem, 'id' | 'name' | 'iconUrl' | 'iconSlug' | 'inlineSvg' | 'category'>;
  accountId?: string;
  size?: number;
};

// Cache fetched muse.ai SVG payloads per account + URL so list re-renders stay instant.
const svgFetchCache = new Map<string, string | null>();
const svgInFlight = new Map<string, Promise<string | null>>();

function extractMusePathAndQuery(url: string): string | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host !== 'muse.ai' && !host.endsWith('.muse.ai')) return null;
    return `${parsed.pathname}${parsed.search}` || '/';
  } catch {
    return null;
  }
}

async function loadAuthenticatedMuseSvg(accountId: string, url: string): Promise<string | null> {
  const key = `${accountId}:${url}`;
  if (svgFetchCache.has(key)) return svgFetchCache.get(key) ?? null;
  const existing = svgInFlight.get(key);
  if (existing) return existing;

  const task = (async (): Promise<string | null> => {
    try {
      const pathAndQuery = extractMusePathAndQuery(url);
      if (!pathAndQuery || typeof museNative.request !== 'function') {
        svgFetchCache.set(key, null);
        return null;
      }
      const res = await museNative.request(accountId, pathAndQuery, 'GET', null);
      const body = typeof res?.body === 'string' ? res.body.trim() : '';
      if (res?.status >= 200 && res?.status < 300 && /<svg[\s>]/i.test(body)) {
        svgFetchCache.set(key, body);
        return body;
      }
      svgFetchCache.set(key, null);
      return null;
    } catch {
      svgFetchCache.set(key, null);
      return null;
    } finally {
      svgInFlight.delete(key);
    }
  })();

  svgInFlight.set(key, task);
  return task;
}

function BrandVectorMark({ vectorKey, color, size }: { vectorKey?: string; color: string; size: number }) {
  switch (vectorKey) {
    case 'gmail':
    case 'mail':
    case 'outlook':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Rect x={3} y={5} width={18} height={14} rx={2.5} stroke={color} strokeWidth={2} />
          <Polyline points="4,7 12,13 20,7" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      );
    case 'calendar':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Rect x={3.5} y={4.5} width={17} height={16} rx={2.5} stroke={color} strokeWidth={2} />
          <Line x1={3.5} y1={9.5} x2={20.5} y2={9.5} stroke={color} strokeWidth={2} />
          <Line x1={8} y1={2.5} x2={8} y2={6} stroke={color} strokeWidth={2} strokeLinecap="round" />
          <Line x1={16} y1={2.5} x2={16} y2={6} stroke={color} strokeWidth={2} strokeLinecap="round" />
        </Svg>
      );
    case 'drive':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Polygon points="12,3.5 20,17.5 16,20.5 8,20.5 4,17.5" stroke={color} strokeWidth={1.9} strokeLinejoin="round" />
          <Line x1={8} y1={10.5} x2={19.5} y2={17.2} stroke={color} strokeWidth={1.7} />
          <Line x1={12} y1={3.5} x2={8} y2={20.5} stroke={color} strokeWidth={1.7} />
        </Svg>
      );
    case 'docs':
    case 'sheets':
    case 'slides':
    case 'forms':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Rect x={5} y={3} width={14} height={18} rx={2.5} stroke={color} strokeWidth={2} />
          <Line x1={8.5} y1={9} x2={15.5} y2={9} stroke={color} strokeWidth={2} strokeLinecap="round" />
          <Line x1={8.5} y1={13} x2={15.5} y2={13} stroke={color} strokeWidth={2} strokeLinecap="round" />
          <Line x1={8.5} y1={17} x2={13} y2={17} stroke={color} strokeWidth={2} strokeLinecap="round" />
        </Svg>
      );
    case 'contacts':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx={12} cy={8.5} r={3.5} stroke={color} strokeWidth={2} />
          <Path d="M5.5 19.5C6.8 16.5 9.2 15 12 15C14.8 15 17.2 16.5 18.5 19.5" stroke={color} strokeWidth={2} strokeLinecap="round" />
        </Svg>
      );
    case 'tasks':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx={12} cy={12} r={8.5} stroke={color} strokeWidth={2} />
          <Polyline points="8.5,12.2 11,14.8 15.8,9.5" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      );
    case 'instagram':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Rect x={3.5} y={3.5} width={17} height={17} rx={5} stroke={color} strokeWidth={2} />
          <Circle cx={12} cy={12} r={3.8} stroke={color} strokeWidth={2} />
          <Circle cx={16.8} cy={7.2} r={1.2} fill={color} />
        </Svg>
      );
    case 'messenger':
    case 'whatsapp':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path d="M12 3.5C7.03 3.5 3 7.2 3 11.75C3 14.3 4.26 16.58 6.24 18.08V21L9.2 19.38C10.09 19.62 11.03 19.75 12 19.75C16.97 19.75 21 16.05 21 11.5C21 6.95 16.97 3.5 12 3.5Z" stroke={color} strokeWidth={2} strokeLinejoin="round" />
          <Polyline points="8.5,12.2 11,10.2 13,12.2 15.5,10" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      );
    case 'github':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2c2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2a4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6c-.6.6-.6 1.2-.5 2V21" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      );
    case 'figma':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path d="M9 3.5h3v5.5H9a2.75 2.75 0 0 1 0-5.5ZM12 3.5h3a2.75 2.75 0 0 1 0 5.5h-3V3.5ZM9 9h3v5.5H9A2.75 2.75 0 0 1 9 9Zm0 5.5h3v2.75a2.75 2.75 0 1 1-3-2.75Z" stroke={color} strokeWidth={1.8} strokeLinejoin="round" />
          <Circle cx={14.75} cy={11.75} r={2.75} stroke={color} strokeWidth={1.8} />
        </Svg>
      );
    case 'vercel':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Polygon points="12,4 21,19.5 3,19.5" fill={color} />
        </Svg>
      );
    case 'slack':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Line x1={9} y1={4.5} x2={9} y2={19.5} stroke={color} strokeWidth={2.2} strokeLinecap="round" />
          <Line x1={15} y1={4.5} x2={15} y2={19.5} stroke={color} strokeWidth={2.2} strokeLinecap="round" />
          <Line x1={4.5} y1={9} x2={19.5} y2={9} stroke={color} strokeWidth={2.2} strokeLinecap="round" />
          <Line x1={4.5} y1={15} x2={19.5} y2={15} stroke={color} strokeWidth={2.2} strokeLinecap="round" />
        </Svg>
      );
    case 'dropbox':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Polygon points="7.5,4.5 12,7.5 7.5,10.5 3,7.5" stroke={color} strokeWidth={1.8} strokeLinejoin="round" />
          <Polygon points="16.5,4.5 21,7.5 16.5,10.5 12,7.5" stroke={color} strokeWidth={1.8} strokeLinejoin="round" />
          <Polygon points="7.5,10.5 12,13.5 7.5,16.5 3,13.5" stroke={color} strokeWidth={1.8} strokeLinejoin="round" />
          <Polygon points="16.5,10.5 21,13.5 16.5,16.5 12,13.5" stroke={color} strokeWidth={1.8} strokeLinejoin="round" />
        </Svg>
      );
    case 'zoom':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Rect x={3.5} y={7} width={11.5} height={10} rx={2.5} stroke={color} strokeWidth={2} />
          <Polygon points="15,10.5 20.5,7.5 20.5,16.5 15,13.5" stroke={color} strokeWidth={2} strokeLinejoin="round" />
        </Svg>
      );
    case 'lock':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Rect x={5} y={10.5} width={14} height={9.5} rx={2.5} stroke={color} strokeWidth={2} />
          <Path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3" stroke={color} strokeWidth={2} strokeLinecap="round" />
          <Circle cx={12} cy={15} r={1.3} fill={color} />
        </Svg>
      );
    case 'spotify':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx={12} cy={12} r={8.5} stroke={color} strokeWidth={2} />
          <Path d="M8 9.8C10.8 8.9 13.9 9.1 16.4 10.5" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
          <Path d="M8.8 12.6C11.1 11.9 13.5 12.1 15.5 13.2" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
          <Path d="M9.6 15.2C11.4 14.7 13.1 14.9 14.5 15.7" stroke={color} strokeWidth={1.7} strokeLinecap="round" />
        </Svg>
      );
    case 'linear':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx={12} cy={12} r={8} stroke={color} strokeWidth={2} />
          <Line x1={5.5} y1={13.5} x2={10.5} y2={18.5} stroke={color} strokeWidth={1.9} strokeLinecap="round" />
          <Line x1={4.8} y1={10} x2={14} y2={19.2} stroke={color} strokeWidth={1.9} strokeLinecap="round" />
        </Svg>
      );
    default:
      return null;
  }
}

export function MuseConnectorIcon({ connector, accountId, size = 36 }: MuseConnectorIconProps) {
  const { styles, C } = useStyles();
  const brand = getMuseConnectorBrandStyle(connector);
  const inlineSvg = connector.inlineSvg;
  const iconUrl = connector.iconUrl;
  const svgUrl = isMuseSvgUrl(iconUrl);
  const dataSvgXml = iconUrl && svgUrl ? decodeSvgDataUri(iconUrl) : null;
  const isMuseSvg = Boolean(iconUrl && svgUrl && !dataSvgXml && extractMusePathAndQuery(iconUrl));

  const [fetchedSvg, setFetchedSvg] = useState<string | null>(() => {
    if (isMuseSvg && accountId && iconUrl) {
      return svgFetchCache.get(`${accountId}:${iconUrl}`) ?? null;
    }
    return null;
  });
  const [remoteLoaded, setRemoteLoaded] = useState(false);
  const [remoteFailed, setRemoteFailed] = useState(false);

  useEffect(() => {
    setRemoteLoaded(false);
    setRemoteFailed(false);
    if (!isMuseSvg || !accountId || !iconUrl || Platform.OS !== 'ios') {
      setFetchedSvg(null);
      return;
    }
    let active = true;
    void loadAuthenticatedMuseSvg(accountId, iconUrl).then(xml => {
      if (active) setFetchedSvg(xml);
    });
    return () => {
      active = false;
    };
  }, [accountId, iconUrl, isMuseSvg]);

  const radius = Math.max(8, Math.round(size * 0.28));
  const innerSize = Math.round(size * 0.62);
  const resolvedXml = inlineSvg || dataSvgXml || fetchedSvg;
  const canRenderSvgXml = Boolean(resolvedXml && (typeof SvgXml === 'function' || typeof SvgXml === 'string'));
  const canRenderSvgUri = Boolean(
    !canRenderSvgXml
    && !remoteFailed
    && iconUrl
    && svgUrl
    && !isMuseSvg
    && (typeof SvgUri === 'function' || typeof SvgUri === 'string'),
  );
  const canRenderRaster = Boolean(!canRenderSvgXml && !svgUrl && iconUrl && !remoteFailed);

  const vectorEl = BrandVectorMark({ vectorKey: brand.vectorKey, color: brand.fg, size: Math.round(size * 0.56) });

  return (
    <View
      testID={`muse-connector-icon-${connector.id}`}
      style={[
        styles.tile,
        {
          width: size,
          height: size,
          borderRadius: radius,
          backgroundColor: brand.bg,
          borderColor: C.hairline,
        },
      ]}
    >
      {vectorEl ? (
        vectorEl
      ) : (
        <Text
          numberOfLines={1}
          style={[
            styles.glyph,
            {
              color: brand.fg,
              fontSize: brand.glyph.length > 1 ? Math.round(size * 0.34) : Math.round(size * 0.44),
            },
          ]}
        >
          {brand.glyph}
        </Text>
      )}

      {canRenderSvgXml && resolvedXml ? (
        <View style={[styles.remoteLayer, { borderRadius: radius, backgroundColor: '#ffffff' }]}>
          <SvgXml xml={resolvedXml} width={innerSize} height={innerSize} />
        </View>
      ) : null}

      {canRenderSvgUri && iconUrl ? (
        <View style={[styles.remoteLayer, { borderRadius: radius, backgroundColor: '#ffffff' }]}>
          <SvgUri
            uri={iconUrl}
            width={innerSize}
            height={innerSize}
            onError={() => setRemoteFailed(true)}
          />
        </View>
      ) : null}

      {canRenderRaster && iconUrl ? (
        <View
          style={[
            styles.remoteLayer,
            {
              borderRadius: radius,
              backgroundColor: remoteLoaded ? '#ffffff' : 'transparent',
            },
          ]}
        >
          <Image
            source={{ uri: iconUrl }}
            style={{ width: innerSize, height: innerSize, borderRadius: Math.max(4, Math.round(innerSize * 0.22)) }}
            resizeMode="contain"
            onLoad={() => setRemoteLoaded(true)}
            onError={() => setRemoteFailed(true)}
          />
        </View>
      ) : null}
    </View>
  );
}

const useStyles = themedStyles(() => ({
  tile: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: 1,
    flexShrink: 0,
  },
  glyph: {
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  remoteLayer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
