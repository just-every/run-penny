import { buttonClass, fieldClass } from '@/core/features/auth/client-mutations'
import { disclosureChevronClass, fieldLabelClass, fileInputClass } from '@/core/ui/app/classes'
import { backupByteLimit, mutate, type Receipt } from './data-actions'
import { card, heading, lede, note, type DataPageActions } from './data-page-parts'
import { StatusLine } from './status-line'

/** Restore a backup into this empty workspace. A backup downloaded here carries its journal. */
export function RestoreCard({ actions, pendingRestore, locked, onRestored }: { actions: DataPageActions; pendingRestore: string | null; locked: boolean; onRestored: (receipt: Receipt) => Promise<void> }) {
  const { busy, perform, status } = actions
  return <details className={`group ${card}`} open={!!pendingRestore || status?.scope === 'restore'}><summary className={`${disclosureChevronClass} ${heading}`}>Restore a backup</summary><p className={lede}>Restore a Penny JSON backup into an empty, migrated workspace. You can close this page once the restore starts. For a .rer archive and its sidecar, use the local “rer import” command.</p><p className={note}>Supply the source’s latest erasure journal unless you know the backup already contains it. If the journal records an erasure after the backup, get a fresh backup. An empty destination cannot determine whether an older journal is still current.</p>
    <form className="mt-4 space-y-4" onSubmit={event => {
      event.preventDefault(); const form = event.currentTarget
      void perform('Checking the backup and starting the restore…', async () => {
        const values = new FormData(form), archiveFile = values.get('archive') as File, journalFile = values.get('journal') as File | null
        const separate = journalFile && journalFile.size > 0 ? journalFile : null
        if (archiveFile.size > backupByteLimit || (separate?.size ?? 0) > backupByteLimit) throw new Error('A selected file exceeds the 32 MiB restore limit.')
        let decoded: { archive?: unknown; journal?: unknown }, journal: unknown
        try {
          decoded = JSON.parse(await archiveFile.text()) as typeof decoded
          if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) throw new Error()
          journal = separate ? JSON.parse(await separate.text()) : decoded.journal
        } catch { throw new Error('Choose a Penny JSON backup and the source’s latest journal. Restore a .rer archive with the local “rer import” command.') }
        if (!journal) throw new Error('This backup file has no erasure journal inside. Also choose the source workspace’s latest journal.')
        const result = await mutate<Receipt>('import', { archive: decoded.archive ?? decoded, journal, ...(pendingRestore ? { resumeOperationId: pendingRestore } : {}) })
        await onRestored(result)
      }, 'restore')
    }}><label className={fieldLabelClass}>JSON backup file<input className={`${fieldClass} ${fileInputClass}`} type="file" name="archive" accept="application/json,.json" required disabled={busy} /></label><label className={fieldLabelClass}>Source’s latest erasure journal, if saved separately<input className={`${fieldClass} ${fileInputClass}`} type="file" name="journal" accept="application/json,.json" disabled={busy} /></label><button className={buttonClass} disabled={busy || (locked && !pendingRestore)}>{busy && status?.scope === 'restore' ? 'Restoring…' : pendingRestore ? 'Resume this restore' : 'Check and restore'}</button>{status?.scope === 'restore' ? <StatusLine status={status}/> : null}</form>
  </details>
}
