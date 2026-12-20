import { z } from 'zod'
import {
  formatFontSize,
  formatLineHeight,
  READER_DEFAULTS,
  READER_FONT_FAMILIES,
  READER_SETTING_CONSTRAINTS,
} from '../constants'
import { zReaderFontFamilySchema } from './users'

export { formatFontSize, formatLineHeight, READER_DEFAULTS, READER_FONT_FAMILIES, READER_SETTING_CONSTRAINTS }

export const zReaderSettings = z.object({
  fontSize: z.number().int().min(12).max(24),
  lineHeight: z.number().min(1.2).max(2.5),
  fontFamily: zReaderFontFamilySchema,
})

export type ReaderSettings = z.infer<typeof zReaderSettings>

export const zReaderSettingsPartial = zReaderSettings.partial()
export type ReaderSettingsPartial = z.infer<typeof zReaderSettingsPartial>
