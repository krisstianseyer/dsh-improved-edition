/** Internal HTTP facts the sign-in routes read from a Node carrier. */
import type { ConnectionTrustRequest } from '@deepseek-ai/dsh-client-connection'

/** Request metadata accepted by the sign-in routes: the carrier socket also names the client. */
export interface PasswordRequest extends ConnectionTrustRequest {
  readonly socket?: {
    readonly destroyed: boolean
    /** Whether the accepting socket serves TLS; the Cookie carries `Secure` when it does. */
    readonly encrypted?: boolean | undefined
    /** Address of the accepted connection, the key of the sign-in failure counter. */
    readonly remoteAddress?: string | undefined
  } | undefined
}
