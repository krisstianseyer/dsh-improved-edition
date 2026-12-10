/** Curated glyph catalog and accent palette shared by every organization row and picker. */
import type { ComponentType, ReactNode } from 'react'
import {
  IconApiOutlineRegular, IconArchiveOutlineRegular, IconBranchOutlineRegular, IconCodeOutlineRegular,
  IconDatabaseOutlineRegular, IconFolderCloseRegular, IconGlobeOutlineRegular, IconGoalOutlineRegular,
  IconPlayOutlineRegular, IconSkillOutlineRegular, IconSparkleRegular, IconUsersOutlineRegular,
  IconWorkspaceTreeOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'

/** One curated glyph; the key is the durable value stored in organization metadata. */
export interface GlyphDefinition {
  readonly key: string
  readonly labelKey: 'glyphs.folder' | 'glyphs.tree' | 'glyphs.code' | 'glyphs.api' | 'glyphs.database'
    | 'glyphs.globe' | 'glyphs.branch' | 'glyphs.sparkle' | 'glyphs.goal' | 'glyphs.skill' | 'glyphs.play'
    | 'glyphs.users' | 'glyphs.archive'
  readonly Icon: ComponentType<{ size?: number }>
}

/** The built-in glyph set; ordered as the picker shows it. */
export const GLYPHS: readonly GlyphDefinition[] = [
  { key: 'folder', labelKey: 'glyphs.folder', Icon: IconFolderCloseRegular },
  { key: 'tree', labelKey: 'glyphs.tree', Icon: IconWorkspaceTreeOutlineRegular },
  { key: 'code', labelKey: 'glyphs.code', Icon: IconCodeOutlineRegular },
  { key: 'api', labelKey: 'glyphs.api', Icon: IconApiOutlineRegular },
  { key: 'database', labelKey: 'glyphs.database', Icon: IconDatabaseOutlineRegular },
  { key: 'globe', labelKey: 'glyphs.globe', Icon: IconGlobeOutlineRegular },
  { key: 'branch', labelKey: 'glyphs.branch', Icon: IconBranchOutlineRegular },
  { key: 'sparkle', labelKey: 'glyphs.sparkle', Icon: IconSparkleRegular },
  { key: 'goal', labelKey: 'glyphs.goal', Icon: IconGoalOutlineRegular },
  { key: 'skill', labelKey: 'glyphs.skill', Icon: IconSkillOutlineRegular },
  { key: 'play', labelKey: 'glyphs.play', Icon: IconPlayOutlineRegular },
  { key: 'users', labelKey: 'glyphs.users', Icon: IconUsersOutlineRegular },
  { key: 'archive', labelKey: 'glyphs.archive', Icon: IconArchiveOutlineRegular },
]

/** Accent colors offered beside the glyphs. */
export const GLYPH_COLORS: readonly string[] = [
  '#4176e6', '#7c5cff', '#c74bd6', '#e0455f', '#e07a3f',
  '#d9a400', '#3aa66a', '#2aa7a0', '#6b7280', '#111827',
]

/**
 * Render one curated glyph with its accent color.
 * @param props - glyph key, color, size, and the element shown when no key is set.
 * @returns the colored glyph, or the fallback.
 */
export function GlyphMark({ glyph, color, size = 14, fallback }: {
  glyph?: string | undefined
  color?: string | undefined
  size?: number
  fallback?: ReactNode
}) {
  const definition = GLYPHS.find(entry => entry.key === glyph)
  if (definition === undefined) return <>{fallback}</>
  return (
    <span style={color === undefined ? undefined : { color }}>
      <definition.Icon size={size} />
    </span>
  )
}
