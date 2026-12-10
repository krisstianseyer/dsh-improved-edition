/* oxlint-disable typescript/no-unsafe-assignment, typescript/no-unsafe-call,
   typescript/no-unsafe-member-access, typescript/no-unsafe-return
   -- the packaging pipeline is plain .mjs, so these specs read untyped returns. */
import { AR_GLOBAL_HEADER, AR_HEADER_SIZE, arMemberHeader, buildArArchive, renderControlFile } from '../scripts/lib/deb-format.mjs'

function readMembers(archive) {
  expect(archive.subarray(0, 8)).toEqual(AR_GLOBAL_HEADER)
  const members = []
  let offset = 8
  while (offset < archive.length) {
    const header = archive.subarray(offset, offset + AR_HEADER_SIZE)
    const name = header.subarray(0, 16).toString('ascii').trimEnd()
    const size = Number(header.subarray(48, 58).toString('ascii').trim())
    const data = archive.subarray(offset + AR_HEADER_SIZE, offset + AR_HEADER_SIZE + size)
    members.push({ name, size, data })
    offset += AR_HEADER_SIZE + size + (size % 2)
  }
  return members
}

describe('ar member headers', () => {
  it('writes the 60-byte layout Debian ar archives use', () => {
    const header = arMemberHeader({ name: 'debian-binary', size: 4, mtimeSeconds: 1700000000, mode: 0o100644 })
    expect(header).toHaveLength(AR_HEADER_SIZE)
    expect(header.subarray(0, 16).toString('ascii')).toBe('debian-binary   ')
    expect(header.subarray(16, 28).toString('ascii')).toBe('1700000000  ')
    expect(header.subarray(28, 34).toString('ascii')).toBe('0     ')
    expect(header.subarray(34, 40).toString('ascii')).toBe('0     ')
    expect(header.subarray(40, 48).toString('ascii')).toBe('100644  ')
    expect(header.subarray(48, 58).toString('ascii')).toBe('4         ')
    expect(header.subarray(58, 60).toString('ascii')).toBe('`\n')
  })

  it('rejects names and sizes that do not fit their fields', () => {
    expect(() => arMemberHeader({ name: 'x'.repeat(17), size: 1 })).toThrow(/16 bytes/u)
    expect(() => arMemberHeader({ name: 'x', size: -1 })).toThrow(/non-negative/u)
  })
})

describe('ar archives', () => {
  it('concatenates a global header and even-padded members', () => {
    const archive = buildArArchive([
      { name: 'debian-binary', data: Buffer.from('2.0\n'), mtimeSeconds: 1 },
      { name: 'control.tar.gz', data: Buffer.from('abc'), mtimeSeconds: 2 },
    ])
    expect(archive.subarray(0, 8).toString('ascii')).toBe('!<arch>\n')
    const members = readMembers(archive)
    expect(members.map(member => member.name)).toEqual(['debian-binary', 'control.tar.gz'])
    expect(members[0]?.data.toString('ascii')).toBe('2.0\n')
    expect(members[1]?.data.toString('ascii')).toBe('abc')
    // Odd payloads are padded with a newline so the next header starts on an even offset.
    expect(archive.length).toBe(8 + 60 + 4 + 60 + 3 + 1)
    expect(archive.at(-1)).toBe(0x0a)
  })
})

describe('control file rendering', () => {
  it('renders required fields and continuation lines in Debian order', () => {
    const control = renderControlFile({
      packageName: 'dsh-server',
      version: '1.1.0',
      architecture: 'amd64',
      maintainer: 'Krisstian Vega-Seyer',
      depends: ['ca-certificates'],
      installedSizeKiB: 512000,
      description: {
        synopsis: 'DeepSeek Harness remote web server',
        paragraphs: ['Serves the browser UI.', '', 'Rotate the password in /etc/dsh/dsh.env.'],
      },
    })
    expect(control).toBe([
      'Package: dsh-server',
      'Version: 1.1.0',
      'Architecture: amd64',
      'Maintainer: Krisstian Vega-Seyer',
      'Installed-Size: 512000',
      'Depends: ca-certificates',
      'Section: web',
      'Priority: optional',
      'Description: DeepSeek Harness remote web server',
      ' Serves the browser UI.',
      ' .',
      ' Rotate the password in /etc/dsh/dsh.env.',
      '',
    ].join('\n'))
  })

  it('omits Depends when no dependency is declared and rejects a non-numeric version', () => {
    const control = renderControlFile({
      packageName: 'dsh-server',
      version: '1.1.0',
      architecture: 'amd64',
      maintainer: 'Krisstian Vega-Seyer',
      installedSizeKiB: 1,
      description: { synopsis: 's', paragraphs: [] },
    })
    expect(control).not.toContain('Depends:')
    expect(() => renderControlFile({
      packageName: 'dsh-server',
      version: 'v1.1.0',
      architecture: 'amd64',
      maintainer: 'Krisstian Vega-Seyer',
      installedSizeKiB: 1,
      description: { synopsis: 's', paragraphs: [] },
    })).toThrow(/must start with a digit/u)
  })
})




