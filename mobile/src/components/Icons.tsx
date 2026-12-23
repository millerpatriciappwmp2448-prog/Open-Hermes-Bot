import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { box, useTheme } from '../theme';

/**
 * The marks the mockup draws inline: no icon font, no dependency, the same
 * strokes at the same weights.
 */

type IconProps = {
  size?: number;
  color?: string;
  width?: number;
};

const stroke = (color: string, width: number) => ({
  stroke: color,
  strokeWidth: width,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  fill: 'none',
});

export function PlusIcon({ size = 17, color: customColor }: IconProps) {
  const { C } = useTheme();
  const color = customColor ?? C.text;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(color, 1.8)}>
      <Path d="M12 5.5v13M5.5 12h13" />
    </Svg>
  );
}

export function SearchIcon({ size = 13, color: customColor }: IconProps) {
  const { C } = useTheme();
  const color = customColor ?? C.text2;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(color, 2)}>
      <Circle cx="11" cy="11" r="7" />
      <Path d="m20.4 20.4-4.1-4.1" />
    </Svg>
  );
}

export function BackIcon({ size = 18, color: customColor }: IconProps) {
  const { INK } = useTheme();
  const color = customColor ?? INK.quiet;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(color, 1.9)}>
      <Path d="M14.5 5 8 12l6.5 7" />
    </Svg>
  );
}

export function MoreIcon({ size = 18, color: customColor }: IconProps) {
  const { INK } = useTheme();
  const color = customColor ?? INK.quiet;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" fill={color}>
      <Circle cx="5.5" cy="12" r="1.35" />
      <Circle cx="12" cy="12" r="1.35" />
      <Circle cx="18.5" cy="12" r="1.35" />
    </Svg>
  );
}

export function MenuIcon({ size = 18, color: customColor }: IconProps) {
  const { INK } = useTheme();
  const color = customColor ?? INK.quiet;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(color, 1.9)}>
      <Path d="M4.5 7h15M4.5 12h15M4.5 17h15" />
    </Svg>
  );
}

export function ChevronIcon({ size = 13, color: customColor }: IconProps) {
  const { INK } = useTheme();
  const color = customColor ?? INK.quiet;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(color, 2)}>
      <Path d="m9 5 7 7-7 7" />
    </Svg>
  );
}

export function CloseIcon({ size = 12, color: customColor }: IconProps) {
  const { INK } = useTheme();
  const color = customColor ?? INK.quiet;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(color, 2.1)}>
      <Path d="M6 6l12 12M18 6 6 18" />
    </Svg>
  );
}

export function CheckIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  const color = customColor ?? C.paper;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(color, 2.2)}>
      <Path d="m5 12.5 4.5 4.5L19 7" />
    </Svg>
  );
}

export function AttachIcon({ size = 18, color: customColor }: IconProps) {
  const { C } = useTheme();
  const color = customColor ?? C.text;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(color, 1.7)}>
      <Path d="m20.2 11.4-7.8 7.8a5.4 5.4 0 0 1-7.6-7.6l8.2-8.2a3.6 3.6 0 0 1 5.1 5.1l-8.2 8.2a1.8 1.8 0 0 1-2.6-2.6l7.6-7.6" />
    </Svg>
  );
}

export function MicIcon({ size = 17, color: customColor }: IconProps) {
  const { INK } = useTheme();
  const color = customColor ?? INK.onPaper;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(color, 1.9)}>
      <Rect x="9" y="2.8" width="6" height="11" rx="3" />
      <Path d="M18.6 10.6a6.6 6.6 0 0 1-13.2 0" />
      <Path d="M12 17.2v3.4" />
    </Svg>
  );
}

export function MicOffIcon({ size = 17, color: customColor }: IconProps) {
  const { INK } = useTheme();
  const color = customColor ?? INK.onPaper;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(color, 1.9)}>
      <Path d="M15 9.3V5.8a3 3 0 0 0-5.12-2.12" />
      <Path d="M9 9v1.8a3 3 0 0 0 5.12 2.12" />
      <Path d="M18.6 10.6a6.6 6.6 0 0 1-.82 3.18" />
      <Path d="M15.65 15.65A6.6 6.6 0 0 1 5.4 10.6" />
      <Path d="M12 17.2v3.4" />
      <Path d="M4.2 4.2 19.8 19.8" />
    </Svg>
  );
}

export function ArrowUpIcon({ size = 18, color: customColor }: IconProps) {
  const { INK } = useTheme();
  const color = customColor ?? INK.onPaper;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(color, 2)}>
      <Path d="M12 19V5M6 11l6-6 6 6" />
    </Svg>
  );
}

export function StopIcon({ size = 14, color: customColor }: IconProps) {
  const { INK } = useTheme();
  const color = customColor ?? INK.onPaper;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" fill={color}>
      <Rect x="6" y="6" width="12" height="12" rx="2.6" />
    </Svg>
  );
}

export function ChatsIcon({ size = 19, color: customColor }: IconProps) {
  const { C } = useTheme();
  const color = customColor ?? C.paper;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(color, 1.7)}>
      <Path d="M20 11.4a7.6 7.6 0 0 1-8.2 7.6 9 9 0 0 1-2.6-.5L4 20l1.6-4.6A7.5 7.5 0 0 1 4 11.4a7.6 7.6 0 0 1 8-7.6 7.6 7.6 0 0 1 8 7.6Z" />
    </Svg>
  );
}

export function BotsIcon({ size = 19, color: customColor }: IconProps) {
  const { INK } = useTheme();
  const color = customColor ?? INK.quiet;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(color, 1.7)}>
      <Circle cx="12" cy="12" r="8.4" />
      <Path d="M9.1 10v1.7M14.9 10v1.7" />
    </Svg>
  );
}

/** The settings: three rails, three knobs — a gear reads as a sun at this size. */
export function SettingsIcon({ size = 19, color: customColor }: IconProps) {
  const { INK } = useTheme();
  const color = customColor ?? INK.quiet;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(color, 1.7)}>
      <Path d="M3.4 7h6.1M13 7h7.6M3.4 12h2.6M9.8 12h10.8M3.4 17h7.2M14.2 17h6.4" />
      <Circle cx="11.2" cy="7" r="2.2" />
      <Circle cx="7.8" cy="12" r="2.2" />
      <Circle cx="12.4" cy="17" r="2.2" />
    </Svg>
  );
}

export function HiveIcon({ size = 19, color: customColor }: IconProps) {
  const { C } = useTheme();
  const color = customColor ?? C.text;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(color, 1.65)}>
      <Path d="M12 3.9 16 6.2v4.6L12 13.1 8 10.8V6.2Z" fill={color} fillOpacity={0.14} />
      <Path d="M8 10.8 12 13.1v4.6L8 20 4 17.7v-4.6Z" />
      <Path d="M16 10.8 20 13.1v4.6L16 20l-4-2.3v-4.6Z" />
      <Circle cx="12" cy="13.1" r="1.4" fill={color} stroke="none" />
    </Svg>
  );
}

export function FileIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  const color = customColor ?? C.text2;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(color, 1.7)}>
      <Path d="M13.5 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5Z" />
      <Path d="M13.5 3v5.5H19" />
    </Svg>
  );
}

export function PhotoIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  const color = customColor ?? C.text2;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(color, 1.7)}>
      <Rect x="3.5" y="5" width="17" height="14" rx="2.5" />
      <Circle cx="9" cy="10" r="1.6" />
      <Path d="m4.5 17 4.7-4.7 3.3 3.3 2.6-2.6L20 17" />
    </Svg>
  );
}

export function CameraIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  const color = customColor ?? C.text2;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(color, 1.7)}>
      <Path d="M4 8.5h3l1.4-2h7.2L17 8.5h3a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 20 19.5H4A1.5 1.5 0 0 1 2.5 18v-8A1.5 1.5 0 0 1 4 8.5Z" />
      <Circle cx="12" cy="13.5" r="3.2" />
    </Svg>
  );
}

export function PinIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  const color = customColor ?? C.text2;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(color, 1.7)}>
      <Path d="M9.5 3.5h5l-1 5.2 3.8 3.8H6.7l3.8-3.8Z" />
      <Path d="M12 12.5V21" />
    </Svg>
  );
}

export function TrashIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  const color = customColor ?? C.red;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(color, 1.7)}>
      <Path d="M4.5 6.5h15M9.5 6.5V4h5v2.5M6.5 6.5l.8 13h9.4l.8-13" />
      <Path d="M10.2 10v6M13.8 10v6" />
    </Svg>
  );
}

export function CopyIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  const color = customColor ?? C.text2;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(color, 1.7)}>
      <Rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.2" />
      <Path d="M15.5 8.5V6A2 2 0 0 0 13.5 4H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5" />
    </Svg>
  );
}

export function ExportIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text2, 1.7)}>
      <Path d="M12 15V3m-4 4 4-4 4 4M5 11v9h14v-9" />
    </Svg>
  );
}


export function MonitorIcon({ size = 17, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text, 1.75)}>
      <Rect x="3.2" y="4.2" width="17.6" height="12.2" rx="2.4" />
      <Path d="M8.5 20h7M12 16.4V20" />
    </Svg>
  );
}

export function ToolsIcon({ size = 17, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text2, 1.7)}>
      <Path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
      <Circle cx="12" cy="12" r="3.4" />
    </Svg>
  );
}

export function BellIcon({ size = 17, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text2, 1.7)}>
      <Path d="M18 9.5a6 6 0 1 0-12 0c0 5-2.2 6.8-2.2 6.8h16.4S18 14.5 18 9.5Z" />
      <Path d="M10 19.5a2 2 0 0 0 4 0" />
    </Svg>
  );
}

export function StarIcon({ size = 10, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" fill={customColor ?? C.paper}>
      <Path d="M12 2.4l2.92 5.92 6.53.95-4.72 4.6 1.11 6.5L12 17.3l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.4Z" />
    </Svg>
  );
}

export function ReplyIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text, 1.75)}>
      <Path d="M9 14 4 9l5-5" />
      <Path d="M20 20v-7a4 4 0 0 0-4-4H4" />
    </Svg>
  );
}

export function RefreshIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text, 1.75)}>
      <Path d="M20 11a8 8 0 1 0 1.4 5.2" />
      <Path d="M20 4.5V11h-6.5" />
    </Svg>
  );
}

export function UnreadIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text, 1.75)}>
      <Rect x="3.5" y="5.5" width="17" height="13" rx="2.4" />
      <Path d="m4.5 7 7.5 5.4L19.5 7" />
    </Svg>
  );
}

export function FolderIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text, 1.75)}>
      <Path d="M3.5 7.5a2 2 0 0 1 2-2h4.2l2 2.2h6.8a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z" />
    </Svg>
  );
}

export function VoiceWaveIcon({ size = 17, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text, 1.9)}>
      <Path d="M4.5 10v4M8.2 7v10M12 4.5v15M15.8 7v10M19.5 10v4" />
    </Svg>
  );
}

export function ClipboardPasteIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text, 1.75)}>
      <Rect x="8" y="3" width="8" height="3.6" rx="1.4" />
      <Path d="M8 4.8H6a2 2 0 0 0-2 2V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6.8a2 2 0 0 0-2-2h-2" />
      <Path d="M8.5 12h7M8.5 16h4.5" />
    </Svg>
  );
}

export function VolumeIcon({ size = 17, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text, 1.75)}>
      <Path d="M11 5.5 6.8 9H4a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h2.8L11 18.5V5.5Z" />
      <Path d="M15.5 8.8a4.5 4.5 0 0 1 0 6.4M18.3 6.2a8 8 0 0 1 0 11.6" />
    </Svg>
  );
}

export function HangUpIcon({ size = 24, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" fill="none">
      <Path
        fill={customColor ?? C.bg}
        d="M12 7.8C17.2 7.8 20.6 9.8 21.75 13.25C22.15 14.45 21.35 16 19.9 16H17.6C16.5 16 15.7 15.25 15.45 14.25C15.15 13.15 13.95 12.45 12 12.45C10.05 12.45 8.85 13.15 8.55 14.25C8.3 15.25 7.5 16 6.4 16H4.1C2.65 16 1.85 14.45 2.25 13.25C3.4 9.8 6.8 7.8 12 7.8Z"
      />
    </Svg>
  );
}

export function ChevronDownIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text, 2)}>
      <Path d="m6 9 6 6 6-6" />
    </Svg>
  );
}

export function PhoneIcon({ size = 17, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text, 1.8)}>
      <Path d="M21.2 16.6v2.7a1.9 1.9 0 0 1-2.08 1.9 18.6 18.6 0 0 1-8.1-2.88 18.3 18.3 0 0 1-5.64-5.64 18.6 18.6 0 0 1-2.88-8.14A1.9 1.9 0 0 1 4.4 2.5h2.7a1.9 1.9 0 0 1 1.9 1.63c.12.9.34 1.79.66 2.64a1.9 1.9 0 0 1-.43 2l-1.15 1.15a15 15 0 0 0 5.64 5.64l1.15-1.15a1.9 1.9 0 0 1 2-.43c.85.32 1.74.54 2.64.66a1.9 1.9 0 0 1 1.69 1.96Z" />
    </Svg>
  );
}

export function PhoneOffIcon({ size = 17, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text, 1.8)}>
      <Path d="M21.2 16.6v2.7a1.9 1.9 0 0 1-2.08 1.9 18.6 18.6 0 0 1-8.1-2.88 18.3 18.3 0 0 1-5.64-5.64 18.6 18.6 0 0 1-2.88-8.14A1.9 1.9 0 0 1 4.4 2.5h2.7a1.9 1.9 0 0 1 1.9 1.63c.12.9.34 1.79.66 2.64a1.9 1.9 0 0 1-.43 2l-1.15 1.15a15 15 0 0 0 5.64 5.64l1.15-1.15a1.9 1.9 0 0 1 2-.43c.85.32 1.74.54 2.64.66a1.9 1.9 0 0 1 1.69 1.96Z" />
      <Path d="M3.5 3.5L20.5 20.5" />
    </Svg>
  );
}

export function GridIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  const s = stroke(customColor ?? C.text, 1.75);
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...s}>
      <Rect x="3.8" y="3.8" width="6.8" height="6.8" rx="1.6" />
      <Rect x="13.4" y="3.8" width="6.8" height="6.8" rx="1.6" />
      <Rect x="3.8" y="13.4" width="6.8" height="6.8" rx="1.6" />
      <Rect x="13.4" y="13.4" width="6.8" height="6.8" rx="1.6" />
    </Svg>
  );
}

export function ChatBubbleIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text, 1.75)}>
      <Path d="M20.2 11.6a8 8 0 0 1-.86 3.63 8.1 8.1 0 0 1-7.24 4.47 8 8 0 0 1-3.63-.86L3.8 20.2l1.36-4.67a8 8 0 0 1-.86-3.63 8.1 8.1 0 0 1 4.47-7.24 8 8 0 0 1 3.63-.86h.5a8.08 8.08 0 0 1 7.3 7.3v.5Z" />
    </Svg>
  );
}

export function LightbulbIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text, 1.75)}>
      <Path d="M9 18h6M10 21h4M15.2 14.2c.9-.85 1.8-2.05 1.8-4.2a5 5 0 1 0-10 0c0 2.15.9 3.35 1.8 4.2.5.48.9 1.15 1 1.8h4.4c.1-.65.5-1.32 1-1.8Z" />
    </Svg>
  );
}

export function SparklesIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text, 1.75)}>
      <Path d="m12 3 1.7 4.7L18.4 9.4l-4.7 1.7L12 15.8l-1.7-4.7L5.6 9.4l4.7-1.7L12 3Z" />
      <Path d="M18.5 16v3.5M16.75 17.75h3.5" />
    </Svg>
  );
}

export function ClockIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text, 1.75)}>
      <Circle cx="12" cy="12" r="8.5" />
      <Path d="M12 7.5V12l3 2" />
    </Svg>
  );
}

export function ShieldIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text, 1.75)}>
      <Path d="M12 3.2 5 6.2v5.4c0 4.6 3 8.4 7 9.6 4-1.2 7-5 7-9.6V6.2L12 3.2Z" />
      <Path d="m9.2 12.2 2 2 3.8-4" />
    </Svg>
  );
}

export function KeyboardIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text, 1.75)}>
      <Rect x="2.8" y="5.5" width="18.4" height="13" rx="2.4" />
      <Path d="M6.8 9.5h1M10.2 9.5h1M13.6 9.5h1M16.8 9.5h.4M7.2 14.5h9.6" />
    </Svg>
  );
}

export function CpuIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text2, 1.75)}>
      <Rect x="6.5" y="6.5" width="11" height="11" rx="2.2" />
      <Rect x="9.5" y="9.5" width="5" height="5" rx="0.8" />
      <Path d="M9.5 3.2v3.3M14.5 3.2v3.3M9.5 17.5v3.3M14.5 17.5v3.3M3.2 9.5h3.3M3.2 14.5h3.3M17.5 9.5h3.3M17.5 14.5h3.3" />
    </Svg>
  );
}

export function BugIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text2, 1.75)}>
      <Path d="M9 7.5a3 3 0 0 1 6 0" />
      <Path d="M7.5 9.5h9v4.8a4.5 4.5 0 0 1-9 0V9.5Z" />
      <Path d="M12 9.5v9.3M4.5 11.5h3M16.5 11.5h3M5 16l2.6-1.2M19 16l-2.6-1.2M6 8l1.8 1.5M18 8l-1.8 1.5" />
    </Svg>
  );
}

export function ChecklistIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text2, 1.75)}>
      <Rect x="4" y="4" width="16" height="16" rx="3.2" />
      <Path d="m8.5 12.2 2.4 2.4 4.8-5" />
    </Svg>
  );
}

export function GitDiffIcon({ size = 16, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text2, 1.75)}>
      <Circle cx="7" cy="6.5" r="2.2" />
      <Circle cx="17" cy="17.5" r="2.2" />
      <Path d="M7 8.8V18M17 15.2V10a3.2 3.2 0 0 0-3.2-3.2H11.5" />
      <Path d="m13.5 4.8-2.2 2 2.2 2" />
    </Svg>
  );
}

export function DoubleCheckIcon({ size = 15, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text2, 1.9)}>
      <Path d="m3.5 12.8 4 4L16 8.3" />
      <Path d="m10.5 14.3 2.5 2.5 7.5-8.5" />
    </Svg>
  );
}

export function BoltIcon({ size = 15, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text2, 1.85)}>
      <Path d="M13 3 5.5 13.5H12l-1 7.5 7.5-10.5H12L13 3Z" />
    </Svg>
  );
}

export function PlanListIcon({ size = 15, color: customColor }: IconProps) {
  const { C } = useTheme();
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(customColor ?? C.text2, 1.85)}>
      <Path d="M8.5 7h11M8.5 12h11M8.5 17h7.5" />
      <Circle cx="4.8" cy="7" r="1" fill={customColor ?? C.text2} stroke="none" />
      <Circle cx="4.8" cy="12" r="1" fill={customColor ?? C.text2} stroke="none" />
      <Circle cx="4.8" cy="17" r="1" fill={customColor ?? C.text2} stroke="none" />
    </Svg>
  );
}

export function HeartIcon({ size = 15, color: customColor, filled = false }: IconProps & { filled?: boolean }) {
  const { C } = useTheme();
  const c = customColor ?? C.text2;
  return (
    <Svg width={box(size)} height={box(size)} viewBox="0 0 24 24" {...stroke(c, 1.85)}>
      <Path
        d="M12 20.4s-7.2-4.6-9.1-9C1.6 8.3 3.4 5 6.8 5c2 0 3.6 1.1 5.2 2.9C13.6 6.1 15.2 5 17.2 5c3.4 0 5.2 3.3 3.9 6.4-1.9 4.4-9.1 9-9.1 9Z"
        fill={filled ? c : 'none'}
      />
    </Svg>
  );
}
