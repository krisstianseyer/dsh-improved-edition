// @vitest-environment jsdom
/** Folder tree behavior: create, subfolder, rename, and delete over the browser's callbacks. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FolderId, WorkspaceFolderView, WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionNode } from '../src/client/tree.ts'
import { FolderRows } from '../src/client/rows/FolderRows.tsx'

afterEach(cleanup)

const WORKSPACE = 'w1' as WorkspaceId
const FOLDER = 'f1' as FolderId

/** The locale seat: keys double as assertions because the component owns no copy. */
const t = ((key: string) => key) as never

function folder(overrides: Partial<WorkspaceFolderView> = {}): WorkspaceFolderView {
  return {
    folderId: FOLDER,
    workspaceId: WORKSPACE,
    title: 'Design notes',
    sessionIds: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

function setup(folders: readonly WorkspaceFolderView[] = [], members: readonly SessionNode[] = []) {
  const createFolder = vi.fn(async () => {})
  const renameFolder = vi.fn(async () => {})
  const deleteFolder = vi.fn(async () => {})
  const sessionsById = new Map<SessionId, SessionNode>(members.map(node => [node.id, node]))
  render(
    <FolderRows
      workspaceId={WORKSPACE}
      folders={folders}
      organization={{ projects: [], folders: [], workspaceMeta: [], sessionMeta: [] }}
      sessionsById={sessionsById}
      renderSession={node => <div data-testid={`session-${node.id}`}>{node.title}</div>}
      fileSession={vi.fn(async () => {})}
      createFolder={createFolder}
      renameFolder={renameFolder}
      deleteFolder={deleteFolder}
      customizeFolder={vi.fn()}
      t={t}
    />,
  )
  return { createFolder, renameFolder, deleteFolder }
}

describe('FolderRows', () => {
  it('offers New folder in a Workspace that holds none and creates the typed name', async () => {
    const calls = setup()
    fireEvent.click(screen.getByRole('button', { name: 'folders.add' }))
    const input = screen.getByLabelText('folders.name')
    fireEvent.change(input, { target: { value: '  Specs  ' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => { expect(calls.createFolder).toHaveBeenCalledWith(WORKSPACE, 'Specs') })
    expect(screen.queryByLabelText('folders.name')).toBeNull()
  })

  it('creates a subfolder of the row that asked for it', async () => {
    const calls = setup([folder()])
    fireEvent.click(screen.getByRole('button', { name: 'folders.addSub' }))
    const input = screen.getByLabelText('folders.name')
    fireEvent.change(input, { target: { value: 'Sketches' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => { expect(calls.createFolder).toHaveBeenCalledWith(WORKSPACE, 'Sketches', FOLDER) })
  })

  it('renames a folder in place after editing its seeded title', async () => {
    const calls = setup([folder()])
    fireEvent.click(screen.getByRole('button', { name: 'folders.rename' }))
    const input = screen.getByLabelText('folders.renameField') as HTMLInputElement
    expect(input.value).toBe('Design notes')
    fireEvent.change(input, { target: { value: 'Design specs' } })
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => { expect(calls.renameFolder).toHaveBeenCalledWith(FOLDER, 'Design specs') })
    expect(calls.deleteFolder).not.toHaveBeenCalled()
  })

  it('leaves the folder untouched when a rename is committed unchanged', async () => {
    const calls = setup([folder()])
    fireEvent.click(screen.getByRole('button', { name: 'folders.rename' }))
    const input = screen.getByLabelText('folders.renameField') as HTMLInputElement
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => { expect(screen.queryByLabelText('folders.renameField')).toBeNull() })
    expect(calls.renameFolder).not.toHaveBeenCalled()
  })

  it('confirms before deleting a folder and names it in the dialog', async () => {
    const calls = setup([folder()])
    fireEvent.click(screen.getByRole('button', { name: 'folders.delete' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/folders\.deleteConfirm/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'folders.delete' }))
    await waitFor(() => { expect(calls.deleteFolder).toHaveBeenCalledWith(FOLDER) })
  })

  it('keeps the row and reports the failure when deletion fails', async () => {
    const calls = setup([folder()])
    calls.deleteFolder.mockRejectedValueOnce(new Error('delete failed'))
    fireEvent.click(screen.getByRole('button', { name: 'folders.delete' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'folders.delete' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('delete failed') })
    expect(screen.getByText('Design notes')).toBeTruthy()
  })
})
