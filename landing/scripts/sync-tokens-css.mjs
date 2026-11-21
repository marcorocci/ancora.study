import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const tokensPath = resolve(__dirname, '../../docs/design/tokens.json');
const outPath = resolve(__dirname, '../src/styles/tokens.generated.css');

const tokens = JSON.parse(readFileSync(tokensPath, 'utf8'));
const { light, dark, highlight } = tokens.color;

const css = `/* Generato automaticamente da docs/design/tokens.json — non modificare a mano */
:root {
  --color-ink: ${light.ink};
  --color-ink-solid: ${light.ink};
  --color-ink-hover: ${light['ink-hover']};
  --color-ink-tint: ${light['ink-tint']};
  --color-on-ink: ${light['on-ink']};
  --color-on-ink-muted: ${light['on-ink-muted']};
  --color-amber: ${light.amber};
  --color-amber-tint: ${light['amber-tint']};
  --color-amber-text: ${light['amber-text']};
  --color-paper: ${light.paper};
  --color-surface: ${light.surface};
  --color-surface-muted: ${light['surface-muted']};
  --color-border: ${light.border};
  --color-border-strong: ${light['border-strong']};
  --color-divider: ${light.divider};
  --color-text: ${light.text};
  --color-text-muted: ${light['text-muted']};
  --color-success: ${light.success};
  --color-danger: ${light.danger};
  --color-danger-border: ${light['danger-border']};
  --color-selection: ${light.selection};
  --color-highlight-yellow-bg: ${highlight.yellow['light-bg']};
  --color-highlight-green-bg: ${highlight.green['light-bg']};
  --color-highlight-blue-bg: ${highlight.blue['light-bg']};
  --color-highlight-pink-bg: ${highlight.pink['light-bg']};
}

.dark {
  --color-ink: ${dark.ink};
  --color-ink-solid: ${light.ink};
  --color-ink-hover: ${light['ink-hover']};
  --color-ink-tint: ${dark.border};
  --color-on-ink: ${light['on-ink']};
  --color-on-ink-muted: ${light['on-ink-muted']};
  --color-amber: ${light.amber};
  --color-amber-tint: #3A2B0E;
  --color-amber-text: #F7CE78;
  --color-paper: ${dark.paper};
  --color-surface: ${dark.surface};
  --color-surface-muted: #20242A;
  --color-border: ${dark.border};
  --color-border-strong: #3B424B;
  --color-divider: ${dark.border};
  --color-text: ${dark.text};
  --color-text-muted: ${dark['text-muted']};
  --color-success: #7CC47F;
  --color-danger: ${highlight.pink.solid};
  --color-danger-border: ${dark.border};
  --color-selection: ${dark.selection};
  --color-highlight-yellow-bg: ${highlight.yellow['dark-bg']};
  --color-highlight-green-bg: ${highlight.green['dark-bg']};
  --color-highlight-blue-bg: ${highlight.blue['dark-bg']};
  --color-highlight-pink-bg: ${highlight.pink['dark-bg']};
}
`;

if (!existsSync(outPath) || readFileSync(outPath, 'utf8') !== css) {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, css, 'utf8');
}
