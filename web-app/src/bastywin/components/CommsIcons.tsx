import { IconBrandApple, IconBrandGmail, IconBrandTelegram, IconBrandWindows, IconMail } from '@tabler/icons-react'
import { cn } from '@/lib/utils'

/** The tile icon for a mail service (or messenger). Plain shapes and letters: no logos are downloaded. */
export function ProviderIcon({ provider, className }: { provider: string | null | undefined; className?: string }) {
  const box = cn('shrink-0 rounded-xl flex items-center justify-center text-white', className ?? 'size-12')
  switch (provider) {
    case 'gmail':
      return <div className={cn(box, 'bg-[#ea4335]')}><IconBrandGmail className="size-1/2" /></div>
    case 'yandex':
      return <div className={cn(box, 'bg-[#fc3f1d] font-bold text-xl')}>Я</div>
    case 'mailru':
      return <div className={cn(box, 'bg-[#005ff9] font-bold text-xl')}>@</div>
    case 'icloud':
      return <div className={cn(box, 'bg-[#3e8ef7]')}><IconBrandApple className="size-1/2" /></div>
    case 'fastmail':
      return <div className={cn(box, 'bg-[#0067b9] font-bold text-xl')}>F</div>
    case 'outlook':
      return <div className={cn(box, 'bg-[#0a64d6]')}><IconBrandWindows className="size-1/2" /></div>
    case 'telegram':
      return <div className={cn(box, 'bg-[#2aabee]')}><IconBrandTelegram className="size-1/2" /></div>
    default:
      return <div className={cn(box, 'bg-gradient-to-br from-[#5a9bff] to-[#2a55b8]')}><IconMail className="size-1/2" /></div>
  }
}
