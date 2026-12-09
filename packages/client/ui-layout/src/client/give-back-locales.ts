/** Shell status-bar copy. */
export const zh = {
  giveBack: '❤️ 回馈',
}

/** The shell namespace key union. */
export type ShellKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  giveBack: '❤️ Give Back',
} satisfies Record<ShellKey, string>

/** Japanese copy, checked against the English keys. */
export const ja = {
  giveBack: '❤️ 還元',
} satisfies Record<keyof typeof en, string>

/** Spanish dictionary, checked against the English keys. */
export const es = {
  giveBack: '❤️ Contribuir',
} satisfies Record<keyof typeof en, string>

/** French dictionary, checked against the English keys. */
export const fr = {
  giveBack: '❤️ Donner en retour',
} satisfies Record<keyof typeof en, string>

/** German dictionary, checked against the English keys. */
export const de = {
  giveBack: '❤️ Etwas zurückgeben',
} satisfies Record<keyof typeof en, string>

/** Russian dictionary, checked against the English keys. */
export const ru = {
  giveBack: '❤️ Поддержать',
} satisfies Record<keyof typeof en, string>

/** Portuguese dictionary, checked against the English keys. */
export const pt = {
  giveBack: '❤️ Retribuir',
} satisfies Record<keyof typeof en, string>
