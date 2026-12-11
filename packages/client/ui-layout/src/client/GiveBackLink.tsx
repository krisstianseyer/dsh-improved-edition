/** Shell status bar: the project's support link. */

import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './GiveBackLink.module.css'

/**
 * Render the shell status bar link that invites support for the project.
 * @param props - locale seat carrying the link label.
 * @returns the status bar.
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
