/**
 * Accent color settings and the brand-token overrides derived from them. One
 * normalized `#rrggbb` value feeds both the pre-plugin boot script and
 * ThemeRuntime, so the first paint and the live theme use the same tokens.
 */

/** Settings field carrying the accent color. */
export const ACCENT_FIELD = 'accentColor'

/** Body variable carrying the normalized accent for ThemeRuntime bootstrap. */
export const ACCENT_COLOR_VARIABLE = '--dsh-accent-color'

/** Accent applied when the user-settings document has no override. */
export const DEFAULT_ACCENT = '#4176e6'

/** Preset swatches offered beside the custom color field, deduplicated and ordered warm to cool. */
export const ACCENT_PRESETS: readonly string[] = Object.freeze([
  '#4176e6', '#7c5cff', '#0f9f8f', '#2f9e44', '#e8590c', '#d6336c',
])

/** One override token's value for each base palette. */
export interface AccentTokenModes {
  /** Value applied while the light base palette is active. */
  light: string
  /** Value applied while the dark base palette is active. */
  dark: string
}

/** Brand and interactive alias tokens rewritten by the accent setting. */
export type AccentTokenOverrides = Readonly<Record<string, AccentTokenModes>>

interface Rgb {
  r: number
  g: number
  b: number
}

const WHITE: Rgb = { r: 255, g: 255, b: 255 }
const BLACK: Rgb = { r: 0, g: 0, b: 0 }
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i

/**
 * Normalize one user or stored accent value.
 * @param value - candidate color, with or without surrounding whitespace.
 * @returns lowercase `#rrggbb`, or undefined when the value is not a hex color.
 */
export function parseAccentColor(value: string): string | undefined {
  const trimmed = value.trim()
  if (!HEX_COLOR.test(trimmed)) return undefined
  const digits = trimmed.slice(1).toLowerCase()
  if (digits.length === 6) return `#${digits}`
  return `#${digits[0]}${digits[0]}${digits[1]}${digits[1]}${digits[2]}${digits[2]}`
}

/**
 * Normalize one accent value, falling back to the default for unreadable values.
 * @param value - user or stored value.
 * @returns lowercase `#rrggbb`.
 */
export function normalizeAccentColor(value: string): string {
  return parseAccentColor(value) ?? DEFAULT_ACCENT
}

function hexToRgb(hex: string): Rgb {
  return {
    r: Number.parseInt(hex.slice(1, 3), 16),
    g: Number.parseInt(hex.slice(3, 5), 16),
    b: Number.parseInt(hex.slice(5, 7), 16),
  }
}

function mix(from: Rgb, toward: Rgb, amount: number): Rgb {
  const blend = (left: number, right: number): number => Math.round(left + (right - left) * amount)
  return { r: blend(from.r, toward.r), g: blend(from.g, toward.g), b: blend(from.b, toward.b) }
}

function css({ r, g, b }: Rgb): string {
  return `rgb(${r} ${g} ${b})`
}

/** WCAG relative luminance of one color, used to pick readable foreground ink. */
function luminance({ r, g, b }: Rgb): number {
  const channel = (value: number): number => {
    const scaled = value / 255
    return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

/**
 * Foreground ink that stays readable on one accent fill: a near-black tint for
 * light accents and a near-white tint for dark accents.
 * @param fill - the accent fill color.
 * @returns a CSS color derived from the fill.
 */
function foregroundOn(fill: Rgb): string {
  return luminance(fill) > 0.52 ? css(mix(fill, BLACK, 0.88)) : css(mix(fill, WHITE, 0.92))
}

/**
 * Derive every brand and interactive alias token from one accent color.
 * Light mode uses the chosen color directly; dark mode lifts it toward white so
 * the same choice keeps its contrast on the dark base palette.
 * @param accent - normalized `#rrggbb` accent.
 * @returns token-name to light/dark value pairs for an override layer.
 */
export function accentTokenOverrides(accent: string): AccentTokenOverrides {
  const base = hexToRgb(accent)
  const darkBase = mix(base, WHITE, 0.18)
  const dark = css(darkBase)
  const lightHover = css(mix(base, WHITE, 0.16))
  const darkHover = css(mix(darkBase, BLACK, 0.14))
  return Object.freeze({
    '--dsw-alias-brand-primary': { light: accent, dark },
    '--dsw-alias-brand-primary-new-colorprimary-new-color': { light: accent, dark },
    '--dsw-alias-link': { light: accent, dark },
    '--dsw-alias-state-business-primary': { light: accent, dark },
    '--dsw-alias-button-info-fill': { light: accent, dark },
    '--dsw-alias-button-info-hover': { light: lightHover, dark: darkHover },
    '--dsw-alias-button-primary-hover': { light: lightHover, dark: darkHover },
    '--dsw-alias-label-primary-foreground': { light: foregroundOn(base), dark: foregroundOn(darkBase) },
    '--dsw-alias-interactive-bg-hover-accent': {
      light: `color-mix(in srgb, ${accent} 14%, transparent)`,
      dark: `color-mix(in srgb, ${dark} 24%, transparent)`,
    },
    '--dsw-alias-state-business-tertiary': {
      light: `color-mix(in srgb, ${accent} 16%, transparent)`,
      dark: `color-mix(in srgb, ${dark} 28%, transparent)`,
    },
  })
}

/**
 * Pick the accent-derived token values for one resolved palette.
 * @param accent - normalized `#rrggbb` accent.
 * @param colorScheme - resolved palette of the active theme.
 * @returns token-name to CSS value for that palette.
 */
export function accentTokenValues(accent: string, colorScheme: 'light' | 'dark'): Record<string, string> {
  const values: Record<string, string> = {}
  for (const [name, modes] of Object.entries(accentTokenOverrides(accent))) values[name] = modes[colorScheme]
  return values
}
