import { Component, type ReactNode } from 'react';
import { SvgUri, SvgXml } from 'react-native-svg';

const MAX_SVG_XML_BYTES = 250_000;

type Props = {
  xml?: string | null;
  width: number;
  height: number;
  fallback?: ReactNode;
};

type State = {
  hasError: boolean;
  lastXml: string | null | undefined;
};

export function isSafeSvgXml(xml?: string | null): xml is string {
  if (typeof xml !== 'string') return false;
  const trimmed = xml.trim();
  if (!trimmed || trimmed.length > MAX_SVG_XML_BYTES) return false;
  if (!/<svg[\s>]/i.test(trimmed)) return false;
  if (/<script[\s>]/i.test(trimmed)) return false;
  return true;
}

/**
 * Error-boundary wrapper around react-native-svg's SvgXml so malformed or
 * unsupported remote SVG payloads gracefully fall back instead of crashing iOS.
 */
export class SafeSvgXml extends Component<Props, State> {
  state: State = {
    hasError: false,
    lastXml: this.props.xml,
  };

  static getDerivedStateFromProps(nextProps: Props, prevState: State): Partial<State> | null {
    if (nextProps.xml !== prevState.lastXml) {
      return {
        hasError: false,
        lastXml: nextProps.xml,
      };
    }
    return null;
  }

  static getDerivedStateFromError(): Partial<State> {
    return { hasError: true };
  }

  componentDidCatch(): void {
    // Error is contained by rendering fallback; prevent bubble to CrashGuard.
  }

  render() {
    const { xml, width, height, fallback = null } = this.props;
    if (this.state.hasError || !isSafeSvgXml(xml)) {
      return fallback;
    }
    if (typeof SvgXml !== 'function' && typeof SvgXml !== 'string') {
      return fallback;
    }
    return <SvgXml xml={xml} width={width} height={height} />;
  }
}

type UriProps = {
  uri?: string | null;
  width: number;
  height: number;
  onError?: () => void;
  fallback?: ReactNode;
};

type UriState = {
  hasError: boolean;
  lastUri: string | null | undefined;
};

/**
 * Error-boundary wrapper around react-native-svg's SvgUri so failed or malformed
 * remote SVG downloads degrade cleanly instead of crashing the iOS Fabric tree.
 */
export class SafeSvgUri extends Component<UriProps, UriState> {
  state: UriState = {
    hasError: false,
    lastUri: this.props.uri,
  };

  static getDerivedStateFromProps(nextProps: UriProps, prevState: UriState): Partial<UriState> | null {
    if (nextProps.uri !== prevState.lastUri) {
      return {
        hasError: false,
        lastUri: nextProps.uri,
      };
    }
    return null;
  }

  static getDerivedStateFromError(): Partial<UriState> {
    return { hasError: true };
  }

  componentDidCatch(): void {
    this.props.onError?.();
  }

  render() {
    const { uri, width, height, onError, fallback = null } = this.props;
    if (this.state.hasError || typeof uri !== 'string' || !/^https?:\/\//i.test(uri.trim())) {
      return fallback;
    }
    if (typeof SvgUri !== 'function' && typeof SvgUri !== 'string') {
      return fallback;
    }
    return (
      <SvgUri
        uri={uri}
        width={width}
        height={height}
        onError={() => {
          this.setState({ hasError: true });
          onError?.();
        }}
      />
    );
  }
}
