import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { CheckIcon, CopyIcon } from './Icons';
import type { Bot } from '../data';
import { t } from '../i18n';
import { highlightCodeBlock, SYNTAX_DARK_COLORS } from '../codeHighlight';
import { parseDisplayMathLayout, renderLatexToUnicode } from '../latexMath';
import { themedStyles } from '../theme';

export type MarkdownBlock =
  | { kind: 'code'; lang: string; content: string }
  | { kind: 'math'; tex: string }
  | { kind: 'heading'; level: 1 | 2 | 3; text: string }
  | { kind: 'blockquote'; text: string }
  | { kind: 'list'; ordered: boolean; items: { marker: string; text: string }[] }
  | { kind: 'table'; headers: string[]; rows: string[][] }
  | { kind: 'image'; alt: string; url: string }
  | { kind: 'hr' }
  | { kind: 'paragraph'; text: string };

type InlineToken =
  | { kind: 'text'; value: string }
  | { kind: 'bold'; value: string }
  | { kind: 'italic'; value: string }
  | { kind: 'strike'; value: string }
  | { kind: 'code'; value: string }
  | { kind: 'math'; value: string }
  | { kind: 'link'; label: string; url: string }
  | { kind: 'mention'; value: string };

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map(cell => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length >= 2 && cells.every(cell => /^:?-{3,}:?$/.test(cell));
}

export function parseMarkdownBlocks(rawText: string): MarkdownBlock[] {
  const text = (rawText || '').replace(/\r\n/g, '\n');
  if (!text.trim()) return [];
  const lines = text.split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = trimmed.match(/^```([a-zA-Z0-9_+#.-]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && lines[i].trim().startsWith('```')) i += 1;
      blocks.push({ kind: 'code', lang, content: codeLines.join('\n') });
      continue;
    }

    // Display LaTeX math block: $$...$$ or \[...\]
    const singleDollarMath = trimmed.match(/^\$\$(.+)\$\$$/);
    if (singleDollarMath) {
      blocks.push({ kind: 'math', tex: singleDollarMath[1].trim() });
      i += 1;
      continue;
    }
    const singleBracketMath = trimmed.match(/^\\\[(.+)\\\]$/);
    if (singleBracketMath) {
      blocks.push({ kind: 'math', tex: singleBracketMath[1].trim() });
      i += 1;
      continue;
    }
    if (trimmed === '$$' || trimmed === '\\[') {
      const closer = trimmed === '$$' ? '$$' : '\\]';
      const mathLines: string[] = [];
      i += 1;
      while (i < lines.length && lines[i].trim() !== closer) {
        mathLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && lines[i].trim() === closer) i += 1;
      if (mathLines.join('\n').trim()) {
        blocks.push({ kind: 'math', tex: mathLines.join('\n').trim() });
      }
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ kind: 'hr' });
      i += 1;
      continue;
    }

    // Standalone image: ![alt](https://...) or local Muse sandbox media (optionally hidden when rendered as card)
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
    if (imgMatch) {
      if (/^https?:\/\//i.test(imgMatch[2])) {
        blocks.push({ kind: 'image', alt: imgMatch[1], url: imgMatch[2] });
        i += 1;
        continue;
      }
      if (/^(?:sandbox:\/\/|\/?(?:workspace|home|tmp|Users)\/|\/(?:fs|media)\/raw\/|\/api\/session\/fileserver-read\?)/i.test(imgMatch[2])) {
        blocks.push({ kind: 'image', alt: imgMatch[1], url: imgMatch[2] });
        i += 1;
        continue;
      }
    }

    // Heading
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({
        kind: 'heading',
        level: Math.min(3, headingMatch[1].length) as 1 | 2 | 3,
        text: headingMatch[2].trim(),
      });
      i += 1;
      continue;
    }

    // Markdown table
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push({ kind: 'table', headers, rows });
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ kind: 'blockquote', text: quoteLines.join('\n') });
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: { marker: string; text: string }[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push({ marker: '•', text: lines[i].trim().replace(/^[-*•]\s+/, '') });
        i += 1;
      }
      blocks.push({ kind: 'list', ordered: false, items });
      continue;
    }

    // Ordered list
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: { marker: string; text: string }[] = [];
      while (i < lines.length) {
        const m = lines[i].trim().match(/^(\d+[.)])\s+(.+)$/);
        if (!m) break;
        items.push({ marker: m[1], text: m[2] });
        i += 1;
      }
      blocks.push({ kind: 'list', ordered: true, items });
      continue;
    }

    // Paragraph (coalesce contiguous plain lines)
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length) {
      const next = lines[i];
      const nextTrim = next.trim();
      if (
        !nextTrim ||
        /^```/.test(nextTrim) ||
        nextTrim === '$$' ||
        nextTrim === '\\[' ||
        /^\$\$(.+)\$\$$/.test(nextTrim) ||
        /^\\\[(.+)\\\]$/.test(nextTrim) ||
        /^#{1,6}\s+/.test(nextTrim) ||
        /^>\s?/.test(nextTrim) ||
        /^[-*•]\s+/.test(nextTrim) ||
        /^\d+[.)]\s+/.test(nextTrim) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(nextTrim) ||
        /^!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)$/.test(nextTrim) ||
        (next.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(next);
      i += 1;
    }
    blocks.push({ kind: 'paragraph', text: paraLines.join('\n') });
  }

  return blocks;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function tokenizeInline(text: string, mentionNames: readonly string[]): InlineToken[] {
  const mentionPart = mentionNames.length
    ? `@(?:${mentionNames.map(escapeRegExp).join('|')})`
    : null;
  const parts = [
    '`([^`\\n]+)`',
    '\\\\\\((.+?)\\\\\\)',
    '\\$(?!\\s)(?=[^$\\n]*[a-zA-Z\\\\=+\\-*/^_])([^$\\n]+?)(?<!\\s)\\$',
    '\\[([^\\]\\n]+)\\]\\(((?:https?:\\/\\/|api-key:|oauth:|password:|connector:|connector_scope:|hatch:\\/\\/|\\/)[^\\s)]+)\\)',
    '\\*\\*([^\\n*]+?)\\*\\*',
    '__([^\\n_]+?)__',
    '~~([^\\n~]+?)~~',
    '(?<!\\*)\\*([^\\n*]+?)\\*(?!\\*)',
    '(https?:\\/\\/[^\\s<>()]+[^\\s<>().,!?;:\'"])',
  ];
  if (mentionPart) parts.push(`(${mentionPart})`);
  const regex = new RegExp(parts.join('|'), 'g');
  const tokens: InlineToken[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > cursor) {
      tokens.push({ kind: 'text', value: text.slice(cursor, match.index) });
    }
    if (match[1] !== undefined) {
      tokens.push({ kind: 'code', value: match[1] });
    } else if (match[2] !== undefined) {
      tokens.push({ kind: 'math', value: match[2] });
    } else if (match[3] !== undefined) {
      tokens.push({ kind: 'math', value: match[3] });
    } else if (match[4] !== undefined && match[5] !== undefined) {
      tokens.push({ kind: 'link', label: match[4], url: match[5] });
    } else if (match[6] !== undefined) {
      tokens.push({ kind: 'bold', value: match[6] });
    } else if (match[7] !== undefined) {
      tokens.push({ kind: 'bold', value: match[7] });
    } else if (match[8] !== undefined) {
      tokens.push({ kind: 'strike', value: match[8] });
    } else if (match[9] !== undefined) {
      tokens.push({ kind: 'italic', value: match[9] });
    } else if (match[10] !== undefined) {
      tokens.push({ kind: 'link', label: match[10], url: match[10] });
    } else if (match[11] !== undefined) {
      tokens.push({ kind: 'mention', value: match[11] });
    }
    cursor = regex.lastIndex;
  }
  if (cursor < text.length) {
    tokens.push({ kind: 'text', value: text.slice(cursor) });
  }
  return tokens;
}

function CodeBlock({
  lang,
  content,
}: {
  lang: string;
  content: string;
}) {
  const { styles, C } = useStyles();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  async function copyCode() {
    try {
      await Clipboard.setStringAsync(content);
      void Haptics.selectionAsync().catch(() => undefined);
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in headless test environments.
    }
  }

  const highlightedLines = useMemo(() => highlightCodeBlock(content, lang), [content, lang]);

  return (
    <View style={styles.codeBlock}>
      <View style={styles.codeHeader}>
        <Text style={styles.codeLang}>
          {lang || 'code'}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copied ? t('已复制代码') : t('复制代码')}
          onPress={() => void copyCode()}
          style={({ pressed }) => [styles.copyBtn, pressed && { opacity: 0.7 }]}
        >
          {copied ? (
            <CheckIcon size={12} color={C.green} />
          ) : (
            <CopyIcon size={12} color="#d1d5db" />
          )}
          <Text style={[styles.copyBtnText, copied && { color: C.green }]}>
            {copied ? t('已复制') : t('复制')}
          </Text>
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.hScroll} contentContainerStyle={styles.codeScroll}>
        {highlightedLines ? (
          <Text selectable style={styles.codeText}>
            {highlightedLines.map((tokens, lineIdx) => (
              <Text key={lineIdx}>
                {tokens.map((tok, tokIdx) => (
                  <Text
                    key={tokIdx}
                    style={[
                      { color: SYNTAX_DARK_COLORS[tok.kind] },
                      tok.kind === 'comment' && styles.italic,
                      tok.kind === 'keyword' && styles.bold,
                    ]}
                  >
                    {tok.value}
                  </Text>
                ))}
                {lineIdx < highlightedLines.length - 1 ? '\n' : ''}
              </Text>
            ))}
          </Text>
        ) : (
          <Text selectable style={styles.codeText}>
            {content}
          </Text>
        )}
      </ScrollView>
    </View>
  );
}

function MathBlock({
  tex,
  mine,
  mineInk,
  mineSurfaceLight,
}: {
  tex: string;
  mine: boolean;
  mineInk?: string;
  mineSurfaceLight?: boolean;
}) {
  const { styles, C } = useStyles();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const layout = useMemo(() => parseDisplayMathLayout(tex), [tex]);
  const activeMineInk = mineInk || C.bg;
  const mineBg = mineSurfaceLight ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.12)';
  const mineBorder = mineSurfaceLight ? 'rgba(0,0,0,0.14)' : 'rgba(255,255,255,0.24)';

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  async function copyLatex() {
    try {
      await Clipboard.setStringAsync(tex);
      void Haptics.selectionAsync?.().catch(() => undefined);
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in headless test environments.
    }
  }

  return (
    <View style={[styles.mathBlock, mine && [styles.mathBlockMine, { backgroundColor: mineBg, borderColor: mineBorder }]]} testID="markdown-math-block">
      <View style={styles.mathHeader}>
        <Text style={[styles.mathLabel, mine && [styles.mathLabelMine, { color: activeMineInk }]]}>LaTeX</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copied ? t('已复制公式') : t('复制公式')}
          onPress={() => void copyLatex()}
          style={({ pressed }) => [styles.mathCopyBtn, pressed && { opacity: 0.7 }]}
        >
          {copied ? <CheckIcon size={11} color={C.green} /> : <CopyIcon size={11} color={mine ? activeMineInk : C.text2} />}
          <Text style={[styles.mathCopyText, mine && { color: activeMineInk }, copied && { color: C.green }]}>
            {copied ? t('已复制') : t('复制')}
          </Text>
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.hScroll} contentContainerStyle={styles.mathScroll}>
        {layout.kind === 'fraction' ? (
          <View style={styles.mathRow}>
            {layout.prefix ? <Text selectable style={[styles.mathFormula, mine && { color: activeMineInk }]}>{layout.prefix}</Text> : null}
            <View style={styles.fractionStack}>
              <Text selectable style={[styles.fractionPart, mine && { color: activeMineInk }]}>{layout.numerator}</Text>
              <View style={[styles.fractionBar, mine && { backgroundColor: activeMineInk }]} />
              <Text selectable style={[styles.fractionPart, mine && { color: activeMineInk }]}>{layout.denominator}</Text>
            </View>
            {layout.suffix ? <Text selectable style={[styles.mathFormula, mine && { color: activeMineInk }]}>{layout.suffix}</Text> : null}
          </View>
        ) : (
          <Text selectable style={[styles.mathFormula, mine && { color: activeMineInk }]}>
            {layout.value}
          </Text>
        )}
      </ScrollView>
    </View>
  );
}

function isDarkHexColor(color?: string): boolean {
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return false;
  const r = parseInt(color.slice(1, 3), 16);
  const g = parseInt(color.slice(3, 5), 16);
  const b = parseInt(color.slice(5, 7), 16);
  return (r * 0.299 + g * 0.587 + b * 0.114) < 140;
}

type MarkdownMessageProps = {
  text: string;
  users: Bot[];
  mine?: boolean;
  mineTextColor?: string;
  surfaceTextColor?: string;
  failed?: boolean;
  baseStyle: object;
  onPreviewImage?: (url: string, alt?: string) => void;
  onOpenLink?: (url: string, label: string) => void;
  hideLocalMediaMarkdown?: boolean;
};

function sameMarkdownUsers(prev: Bot[], next: Bot[]): boolean {
  if (prev === next) return true;
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i++) {
    if (prev[i].id !== next[i].id || prev[i].name !== next[i].name) return false;
  }
  return true;
}

export const MarkdownMessage = memo(function MarkdownMessage({
  text,
  users,
  mine = false,
  mineTextColor,
  surfaceTextColor,
  failed = false,
  baseStyle,
  onPreviewImage,
  onOpenLink,
  hideLocalMediaMarkdown = false,
}: MarkdownMessageProps) {
  const { styles, C, scheme } = useStyles();
  const activeMineInk = mineTextColor || surfaceTextColor || C.bg;
  const effectiveInk = mine ? activeMineInk : (surfaceTextColor || null);
  // If user text is dark, the bubble background is light (e.g. dark-mode classic or light-mode editorial).
  const userBubbleIsLight = effectiveInk ? isDarkHexColor(effectiveInk) : scheme === 'dark';
  const mineTintBg = userBubbleIsLight ? 'rgba(0,0,0,0.09)' : 'rgba(255,255,255,0.18)';
  const mineSubtleBg = userBubbleIsLight ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.12)';
  const mineSubtleCodeBg = userBubbleIsLight ? 'rgba(0,0,0,0.07)' : 'rgba(255,255,255,0.13)';
  const mineDividerColor = userBubbleIsLight ? 'rgba(0,0,0,0.16)' : 'rgba(255,255,255,0.28)';
  const mentionNames = useMemo(
    () => users.map(bot => bot.name).filter(Boolean).sort((a, b) => b.length - a.length),
    [users],
  );
  const blocks = useMemo(() => parseMarkdownBlocks(text), [text]);

  function openUrl(url: string, label: string) {
    if (onOpenLink) {
      onOpenLink(url, label);
      return;
    }
    if (!/^https?:\/\//i.test(url)) return;
    void Linking?.openURL?.(url)?.catch?.(() => undefined);
  }

  function renderInline(value: string, extraStyle?: object) {
    const tokens = tokenizeInline(value, mentionNames);
    if (tokens.length === 1 && tokens[0].kind === 'text') {
      return <Text style={[baseStyle, extraStyle]}>{tokens[0].value}</Text>;
    }
    return (
      <Text style={[baseStyle, extraStyle]}>
        {tokens.map((token, idx) => {
          if (token.kind === 'text') return token.value;
          if (token.kind === 'bold') {
            return <Text key={idx} style={styles.bold}>{token.value}</Text>;
          }
          if (token.kind === 'italic') {
            return <Text key={idx} style={styles.italic}>{token.value}</Text>;
          }
          if (token.kind === 'strike') {
            return <Text key={idx} style={styles.strike}>{token.value}</Text>;
          }
          if (token.kind === 'code') {
            return (
              <Text key={idx} style={[styles.inlineCode, effectiveInk && { backgroundColor: mineSubtleCodeBg }]}>
                {` ${token.value} `}
              </Text>
            );
          }
          if (token.kind === 'math') {
            return (
              <Text key={idx} style={[styles.inlineMath, effectiveInk && { backgroundColor: mineSubtleCodeBg }]}>
                {` ${renderLatexToUnicode(token.value)} `}
              </Text>
            );
          }
          if (token.kind === 'link') {
            return (
              <Text
                key={idx}
                style={[styles.link, effectiveInk && [styles.linkMine, { color: effectiveInk }]]}
                onPress={() => openUrl(token.url, token.label)}
              >
                {token.label}
              </Text>
            );
          }
          return (
            <Text key={idx} style={[styles.mention, effectiveInk && { backgroundColor: mineSubtleCodeBg }]}>
              {token.value}
            </Text>
          );
        })}
      </Text>
    );
  }

  if (failed || blocks.length === 0) {
    return renderInline(text);
  }

  // Single plain paragraph with no special formatting stays lightweight.
  if (blocks.length === 1 && blocks[0].kind === 'paragraph') {
    return renderInline(blocks[0].text);
  }

  const NativeImage = Image;

  return (
    <View style={styles.root}>
      {blocks.map((block, index) => {
        if (block.kind === 'code') {
          return <CodeBlock key={index} lang={block.lang} content={block.content} />;
        }
        if (block.kind === 'math') {
          return <MathBlock key={index} tex={block.tex} mine={Boolean(effectiveInk)} mineInk={activeMineInk} mineSurfaceLight={userBubbleIsLight} />;
        }
        if (block.kind === 'heading') {
          const headingStyle =
            block.level === 1
              ? styles.h1
              : block.level === 2
                ? styles.h2
                : styles.h3;
          return <View key={index}>{renderInline(block.text, headingStyle)}</View>;
        }
        if (block.kind === 'blockquote') {
          return (
            <View key={index} style={[styles.quote, effectiveInk && [styles.quoteMine, { borderLeftColor: effectiveInk, backgroundColor: mineSubtleBg }]]}>
              {renderInline(block.text, styles.quoteText)}
            </View>
          );
        }
        if (block.kind === 'list') {
          return (
            <View key={index} style={styles.list}>
              {block.items.map((item, itemIdx) => (
                <View key={itemIdx} style={styles.listRow}>
                  <Text style={[baseStyle, styles.listMarker]}>{item.marker}</Text>
                  <View style={styles.listCopy}>{renderInline(item.text)}</View>
                </View>
              ))}
            </View>
          );
        }
        if (block.kind === 'table') {
          return (
            <ScrollView
              key={index}
              horizontal
              showsHorizontalScrollIndicator={false}
              style={[styles.tableWrap, effectiveInk && { borderColor: mineDividerColor, backgroundColor: mineSubtleBg }]}
            >
              <View>
                <View style={[styles.tableRow, styles.tableHeadRow, effectiveInk && { backgroundColor: mineSubtleBg, borderBottomColor: mineDividerColor }]}>
                  {block.headers.map((header, hIdx) => (
                    <View key={hIdx} style={styles.tableCell}>
                      {renderInline(header, styles.tableHeadText)}
                    </View>
                  ))}
                </View>
                {block.rows.map((row, rIdx) => (
                  <View key={rIdx} style={[styles.tableRow, styles.tableBodyRow]}>
                    {block.headers.map((_, cIdx) => (
                      <View key={cIdx} style={styles.tableCell}>
                        {renderInline(row[cIdx] ?? '', styles.tableCellText)}
                      </View>
                    ))}
                  </View>
                ))}
              </View>
            </ScrollView>
          );
        }
        if (block.kind === 'image') {
          if (!/^https?:\/\//i.test(block.url)) {
            if (hideLocalMediaMarkdown) return null;
            return <View key={index}>{renderInline(block.alt || block.url)}</View>;
          }
          return (
            <Pressable
              key={index}
              accessibilityRole="button"
              accessibilityLabel={block.alt || t('预览图片')}
              onPress={() => onPreviewImage?.(block.url, block.alt)}
              style={styles.inlineImageWrap}
            >
              {NativeImage ? (
                <NativeImage
                  source={{ uri: block.url }}
                  style={styles.inlineImage}
                  resizeMode="cover"
                />
              ) : (
                <Text style={baseStyle}>{block.alt || block.url}</Text>
              )}
              {block.alt ? <Text style={[styles.imageCaption, effectiveInk && { color: effectiveInk, opacity: 0.75 }]}>{block.alt}</Text> : null}
            </Pressable>
          );
        }
        if (block.kind === 'hr') {
          return <View key={index} style={[styles.hr, effectiveInk && { backgroundColor: mineDividerColor }]} />;
        }
        return <View key={index}>{renderInline(block.text)}</View>;
      })}
    </View>
  );
}, (prev, next) => (
  prev.text === next.text
  && prev.mine === next.mine
  && prev.mineTextColor === next.mineTextColor
  && prev.surfaceTextColor === next.surfaceTextColor
  && prev.failed === next.failed
  && prev.baseStyle === next.baseStyle
  && prev.onPreviewImage === next.onPreviewImage
  && prev.onOpenLink === next.onOpenLink
  && prev.hideLocalMediaMarkdown === next.hideLocalMediaMarkdown
  && sameMarkdownUsers(prev.users, next.users)
));

const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' });
const MATH_FONT = Platform.select({ ios: 'Georgia', default: 'serif' });

const useStyles = themedStyles(({ C, INK }) => ({
  root: { gap: 8, maxWidth: '100%', flexShrink: 1 },
  hScroll: { flexGrow: 0, flexShrink: 0 },
  bold: { fontWeight: '700' },
  italic: { fontStyle: 'italic' },
  strike: { textDecorationLine: 'line-through', opacity: 0.7 },
  inlineCode: {
    fontFamily: MONO,
    fontSize: 13.5,
    backgroundColor: C.field,
    borderRadius: 5,
    overflow: 'hidden',
  },
  inlineCodeMine: {
    backgroundColor: 'rgba(255,255,255,0.2)',
  },
  inlineMath: {
    fontFamily: MATH_FONT,
    fontStyle: 'italic',
    backgroundColor: C.field,
    borderRadius: 5,
    overflow: 'hidden',
  },
  mathBlock: {
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: C.cardRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  mathBlockMine: {
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderColor: 'rgba(255,255,255,0.22)',
  },
  mathHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.hairline,
  },
  mathLabel: {
    color: INK.quiet,
    fontSize: 10.5,
    fontWeight: '600',
    letterSpacing: 0.4,
  },
  mathLabelMine: { color: C.bg, opacity: 0.8 },
  mathCopyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  mathCopyText: { color: C.text2, fontSize: 11, fontWeight: '600' },
  mathScroll: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: '100%',
  },
  mathRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  mathFormula: {
    color: C.text,
    fontFamily: MATH_FONT,
    fontSize: 17,
    lineHeight: 24,
  },
  mathFormulaMine: { color: C.bg },
  fractionStack: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  fractionPart: {
    color: C.text,
    fontFamily: MATH_FONT,
    fontSize: 15.5,
    lineHeight: 20,
    paddingHorizontal: 4,
    textAlign: 'center',
  },
  fractionBar: {
    alignSelf: 'stretch',
    height: 1.25,
    backgroundColor: C.text,
    marginVertical: 2,
  },
  link: {
    color: C.blue,
    textDecorationLine: 'underline',
  },
  linkMine: {
    color: C.bg,
    textDecorationLine: 'underline',
  },
  mention: {
    backgroundColor: C.mention,
    borderRadius: 4,
    fontWeight: '600',
  },
  mentionMine: {
    backgroundColor: 'rgba(255,255,255,0.22)',
  },

  h1: { fontSize: 18, fontWeight: '700', lineHeight: 24, letterSpacing: -0.2 },
  h2: { fontSize: 16.5, fontWeight: '700', lineHeight: 22.5, letterSpacing: -0.15 },
  h3: { fontSize: 15.5, fontWeight: '600', lineHeight: 21.5 },

  quote: {
    borderLeftWidth: 3,
    borderLeftColor: C.blue,
    paddingLeft: 10,
    paddingRight: 10,
    paddingVertical: 6,
    backgroundColor: C.field,
    borderRadius: 10,
  },
  quoteMine: {
    borderLeftColor: C.bg,
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  quoteText: { fontSize: 13.5, lineHeight: 19, opacity: 0.88 },

  list: { gap: 4 },
  listRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, maxWidth: '100%' },
  listMarker: { minWidth: 16, fontWeight: '600', opacity: 0.72 },
  listCopy: { flexShrink: 1, minWidth: 0 },

  codeBlock: {
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#141821',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.line,
  },
  codeBlockMine: {
    backgroundColor: 'rgba(0,0,0,0.28)',
    borderColor: 'rgba(255,255,255,0.22)',
  },
  codeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 11,
    paddingVertical: 7,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.09)',
  },
  codeHeaderMine: {
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  codeLang: {
    color: '#9ca3af',
    fontSize: 11,
    fontFamily: MONO,
    fontWeight: '600',
    textTransform: 'lowercase',
  },
  codeLangMine: { color: C.bg, opacity: 0.8 },
  copyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  copyBtnText: { color: '#d1d5db', fontSize: 11, fontWeight: '600' },
  copyBtnTextMine: { color: C.bg },
  codeScroll: { padding: 11 },
  codeText: {
    color: '#f3f4f6',
    fontFamily: MONO,
    fontSize: 12.5,
    lineHeight: 18.5,
  },
  codeTextMine: { color: C.bg },

  tableWrap: {
    flexGrow: 0,
    flexShrink: 0,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.bg,
  },
  tableWrapMine: {
    borderColor: 'rgba(255,255,255,0.24)',
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  tableRow: { flexDirection: 'row' },
  tableHeadRow: {
    backgroundColor: C.field,
    borderBottomWidth: 1,
    borderBottomColor: C.line,
  },
  tableBodyRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.hairline,
  },
  tableCell: {
    minWidth: 86,
    maxWidth: 180,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  tableHeadText: { fontSize: 12.5, fontWeight: '700', lineHeight: 17 },
  tableCellText: { fontSize: 12.5, lineHeight: 17 },

  inlineImageWrap: { gap: 4 },
  inlineImage: {
    width: 220,
    height: 156,
    borderRadius: 12,
    backgroundColor: C.field,
  },
  imageCaption: { color: INK.quiet, fontSize: 11 },
  imageCaptionMine: { color: C.bg, opacity: 0.8 },

  hr: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: C.hairline,
    marginVertical: 2,
  },
  hrMine: {
    backgroundColor: 'rgba(255,255,255,0.28)',
  },
}));
