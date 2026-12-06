import { Dialog } from 'radix-ui'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { ProfileNote } from '@/types'
import { Button } from '@/components/ui/button'

type Props = {
  name: string
  note: ProfileNote
  className?: string
}

export function NoteBubble({ name, note, className }: Props) {
  return (
    <Dialog.Root>
      <div className={cn('absolute z-20 flex items-end gap-1', className)}>
        <span className="relative mb-1 h-8 w-5" aria-hidden>
          <span className="absolute top-0 left-0 size-1 rounded-full border bg-card" />
          <span className="absolute top-2.5 left-1.5 size-1.5 rounded-full border bg-card" />
          <span className="absolute bottom-0 left-3 size-2 rounded-full border bg-card" />
        </span>
        <Dialog.Trigger asChild>
          <button
            type="button"
            aria-label={`Lihat notes ${name}`}
            className="max-w-[45vw] truncate rounded-2xl rounded-bl-md border bg-card px-3 py-1.5 text-left text-xs shadow-sm transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <span className="mr-1" aria-hidden>
              {note.emoji}
            </span>
            {note.body}
          </button>
        </Dialog.Trigger>
      </div>

      <Dialog.Portal>
        <Dialog.Overlay className="fade-in fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content className="fade-in fixed top-1/2 left-1/2 z-50 w-[calc(100%-2rem)] max-w-xs -translate-x-1/2 -translate-y-1/2 rounded-2xl border bg-background p-5 text-center shadow-xl">
          <Dialog.Close asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="absolute top-2 right-2 size-8 rounded-full"
              aria-label="Tutup"
            >
              <X className="size-4" aria-hidden />
            </Button>
          </Dialog.Close>
          <Dialog.Title className="px-8 text-sm font-semibold">Notes {name}</Dialog.Title>
          <p className="mt-4 text-5xl leading-none" aria-hidden>
            {note.emoji}
          </p>
          <Dialog.Description className="mt-3 text-sm break-words whitespace-pre-wrap">
            {note.body}
          </Dialog.Description>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
