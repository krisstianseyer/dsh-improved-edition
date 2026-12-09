/** Status-bar link inviting support for the project. */

import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './GiveBackLink.module.css'

/**
 * Render the Give Back link in the shell status bar.
 * @param props - locale seat carrying the link label.
 * @returns the status-bar link.
 */
export function GiveBackLink({ t }: Pick<PropsLocale<'shell.giveBack'>, 't'>) {
  return (
    <div className={css.bar}>
      <a
        className={css.link}
        href="https://ko-fi.com/krisstian"
        target="_blank"
        rel="noopener noreferrer"
      >
        {t('giveBack')}
      </a>
    </div>
  )
}
