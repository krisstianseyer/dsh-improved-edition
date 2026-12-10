/**
 * Formatting for Debian package files: the `ar` container, the `tar` payload, and the control file.
 * Both archive formats are written here so the build never needs `dpkg-deb` or a host `tar`.
 */

import { createReadStream, createWriteStream, statSync } from 'node:fs'
import { once } from 'node:events'

/** Bytes that begin every `ar` archive. */
export const AR_GLOBAL_HEADER = Buffer.from('!<arch>\n', 'ascii')

/** Bytes of one fixed-size `ar` member header. */
export const AR_HEADER_SIZE = 60

/** Bytes of one `tar` header block. */
export const TAR_BLOCK_SIZE = 512

function requireAscii(name, value, limit) {
  if (Buffer.byteLength(value, 'ascii') > limit) throw new Error(`ar: ${name} field is longer than ${String(limit)} bytes: ${value}`)
  return value
}

/**
 * Render one `ar` member header.
 * @param member - Member metadata.
 * @param member.name - Member name, at most 16 ASCII bytes; the build uses short names.
 * @param member.size - Payload size in bytes.
 * @param member.mtimeSeconds - Modification time in whole seconds.
 * @param member.mode - Unix mode, written as octal; defaults to a regular 0644 file.
 * @param member.uid - Numeric owner id.
 * @param member.gid - Numeric group id.
 * @returns Exactly {@link AR_HEADER_SIZE} bytes.
 */
export function arMemberHeader({ name, size, mtimeSeconds = 0, mode = 0o100644, uid = 0, gid = 0 }) {
  for (const [field, value] of [['size', size], ['mtimeSeconds', mtimeSeconds], ['mode', mode], ['uid', uid], ['gid', gid]]) {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`ar: ${field} must be a non-negative integer, got ${String(value)}`)
  }
  const header = Buffer.alloc(AR_HEADER_SIZE, 0x20)
  header.write(requireAscii('name', name, 16), 0, 'ascii')
  header.write(String(mtimeSeconds), 16, 'ascii')
  header.write(String(uid), 28, 'ascii')
  header.write(String(gid), 34, 'ascii')
  header.write(mode.toString(8), 40, 'ascii')
  header.write(String(size), 48, 'ascii')
  header.write('`\n', 58, 'ascii')
  return header
}

/**
 * Build a complete `ar` archive from in-memory members, in the order given.
 * @param members - Members to concatenate after the global header.
 * @param members.name - Member name.
 * @param members.data - Payload bytes.
 * @param members.mtimeSeconds - Modification time in whole seconds.
 * @param members.mode - Unix mode.
 * @returns The archive bytes.
 */
export function buildArArchive(members) {
  const parts = [AR_GLOBAL_HEADER]
  for (const member of members) {
    parts.push(arMemberHeader({ name: member.name, size: member.data.length, mtimeSeconds: member.mtimeSeconds, mode: member.mode }))
    parts.push(member.data)
    if (member.data.length % 2 === 1) parts.push(Buffer.from('\n', 'ascii'))
  }
  return Buffer.concat(parts)
}

function writeOctal(header, offset, length, value) {
  const text = value.toString(8).padStart(length - 1, '0')
  if (text.length > length - 1) throw new Error(`tar: value ${String(value)} does not fit a ${String(length)}-byte octal field`)
  header.write(text, offset, 'ascii')
  header[offset + length - 1] = 0
}

function tarHeader({ name, mode, uid, gid, size, mtimeSeconds, typeflag, linkname = '' }) {
  const header = Buffer.alloc(TAR_BLOCK_SIZE)
  header.write(name, 0, Math.min(name.length, 100), 'utf8')
  writeOctal(header, 100, 8, mode)
  writeOctal(header, 108, 8, uid)
  writeOctal(header, 116, 8, gid)
  writeOctal(header, 124, 12, size)
  writeOctal(header, 136, 12, mtimeSeconds)
  header.fill(0x20, 148, 156)
  header.write(typeflag, 156, 'ascii')
  header.write(linkname, 157, Math.min(linkname.length, 100), 'utf8')
  header.write('ustar\u000000', 257, 'ascii')
  header.write('root', 265, 'ascii')
  header.write('root', 297, 'ascii')
  writeOctal(header, 329, 8, 0)
  writeOctal(header, 337, 8, 0)
  let checksum = 0
  for (const byte of header) checksum += byte
  header.write(checksum.toString(8).padStart(6, '0'), 148, 'ascii')
  header[154] = 0
  header[155] = 0x20
  return header
}

/**
 * Write a `tar` archive with explicit modes, GNU long-name records, and no host metadata.
 * `dpkg` accepts this as its `data.tar` and `control.tar` payload.
 */
export class TarWriter {
  #stream
  #mtimeSeconds

  /**
   * @param destination - Archive path.
   * @param options - Writer options.
   * @param options.mtimeSeconds - Modification time every entry records.
   */
  constructor(destination, { mtimeSeconds = Math.floor(Date.now() / 1000) } = {}) {
    this.#stream = createWriteStream(destination)
    this.#mtimeSeconds = mtimeSeconds
  }

  async #write(buffer) {
    if (!this.#stream.write(buffer)) await once(this.#stream, 'drain')
  }

  async #pad(size) {
    const remainder = size % TAR_BLOCK_SIZE
    if (remainder !== 0) await this.#write(Buffer.alloc(TAR_BLOCK_SIZE - remainder))
  }

  async #header(name, { mode, size, typeflag }) {
    const nameBytes = Buffer.from(name, 'utf8')
    if (nameBytes.length > 100) {
      const longName = Buffer.concat([nameBytes, Buffer.from([0])])
      await this.#write(tarHeader({ name: '././@LongLink', mode: 0o644, uid: 0, gid: 0, size: longName.length, mtimeSeconds: this.#mtimeSeconds, typeflag: 'L' }))
      await this.#write(longName)
      await this.#pad(longName.length)
      await this.#write(tarHeader({ name: nameBytes.subarray(0, 100).toString('utf8'), mode, uid: 0, gid: 0, size, mtimeSeconds: this.#mtimeSeconds, typeflag }))
      return
    }
    await this.#write(tarHeader({ name, mode, uid: 0, gid: 0, size, mtimeSeconds: this.#mtimeSeconds, typeflag }))
  }

  /**
   * Append a directory entry.
   * @param path - Archive path; a trailing slash is added.
   * @param mode - Unix mode.
   */
  async addDirectory(path, mode = 0o755) {
    await this.#header(path.endsWith('/') ? path : `${path}/`, { mode, size: 0, typeflag: '5' })
  }

  /**
   * Append one file from a source path or an in-memory buffer.
   * @param path - Archive path.
   * @param entry - File content and mode.
   * @param entry.source - Host file to stream; preferred for large payloads.
   * @param entry.data - In-memory bytes, used when no source is given.
   * @param entry.mode - Unix mode.
   */
  async addFile(path, { source, data, mode = 0o644 } = {}) {
    if (source === undefined && data === undefined) throw new Error(`tar: ${path} has no source or data`)
    const size = source === undefined ? data.length : statSync(source).size
    await this.#header(path, { mode, size, typeflag: '0' })
    if (source === undefined) await this.#write(data)
    else for await (const chunk of createReadStream(source)) await this.#write(chunk)
    await this.#pad(size)
  }

  /** Write the two trailing zero blocks and wait for the file to close. */
  async finish() {
    await this.#write(Buffer.alloc(TAR_BLOCK_SIZE * 2))
    this.#stream.end()
    await once(this.#stream, 'close')
  }
}

/**
 * Render a Debian `control` file.
 * @param fields - Declared fields.
 * @param fields.packageName - Package name.
 * @param fields.version - Package version.
 * @param fields.architecture - Debian architecture.
 * @param fields.maintainer - Maintainer field value.
 * @param fields.depends - Comma-separated dependency list; omitted when empty.
 * @param fields.section - Section, default `web`.
 * @param fields.priority - Priority, default `optional`.
 * @param fields.installedSizeKiB - Installed size in KiB.
 * @param fields.homepage - Optional homepage URL.
 * @param fields.description - Synopsis and extended description paragraphs.
 * @param fields.description.synopsis - Single-line summary.
 * @param fields.description.paragraphs - Extended paragraphs; empty lines become `.` continuation lines.
 * @returns The control file text, ending with a newline.
 */
export function renderControlFile({
  packageName, version, architecture, maintainer, depends = [], section = 'web', priority = 'optional',
  installedSizeKiB, homepage, description,
}) {
  if (!/^\d/u.test(version)) throw new Error(`control: version must start with a digit, got ${version}`)
  if (!Number.isSafeInteger(installedSizeKiB) || installedSizeKiB < 0) throw new Error('control: installedSizeKiB must be a non-negative integer')
  const lines = [
    `Package: ${packageName}`,
    `Version: ${version}`,
    `Architecture: ${architecture}`,
    `Maintainer: ${maintainer}`,
    `Installed-Size: ${String(installedSizeKiB)}`,
    ...depends.length === 0 ? [] : [`Depends: ${depends.join(', ')}`],
    `Section: ${section}`,
    `Priority: ${priority}`,
    ...homepage === undefined ? [] : [`Homepage: ${homepage}`],
    `Description: ${description.synopsis}`,
    ...description.paragraphs.flatMap(paragraph => paragraph === '' ? [' .'] : paragraph.split('\n').map(line => ` ${line}`)),
    '',
  ]
  return lines.join('\n')
}
