/** Shell status bar: the build version and the project's support link. */

import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './GiveBackLink.module.css'

/**
 * The build identity inlined by this build.
 * @returns `v<version>` with the commit and a dirty mark when available, otherwise
 *   `undefined` for a build that recorded no version.
 */
function buildIdentity(): string | undefined {
  const version = process.env.DSH_CLIENT_VERSION
  if (version === undefined) return undefined
  const commit = process.env.DSH_CLIENT_COMMIT_HASH
  return `v${version}`
    + (commit === undefined ? '' : `-${commit}`)
    + (process.env.DSH_CLIENT_GIT_DIRTY === 'true' ? '-dirty' : '')
}

/**
 * Render the shell status bar: the running build's version, then the link that
 * invites support for the project.
 * @param props - locale seat carrying the link label.
 * @returns the status bar.
 */
export function GiveBackLink({ t }: Pick<PropsLocale<'shell.giveBack'>, 't'>) {
  const identity = buildIdentity()
  return (
    <div className={css.bar}>
      {identity !== undefined && (
        <span className={css.version} title={identity} data-build-version>{identity}</span>
      )}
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
