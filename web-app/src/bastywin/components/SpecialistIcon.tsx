import {
  IconBook,
  IconBrain,
  IconCar,
  IconDeviceMobile,
  IconFirstAidKit,
  IconPlant,
  IconSparkles,
  IconTent,
  IconTool,
  IconTargetArrow,
  IconLanguage,
  IconShoppingCart,
} from '@tabler/icons-react'

/** The admin types an icon name for each specialist; unknown names fall back to a spark. */
const ICONS = {
  sparkles: IconSparkles,
  tent: IconTent,
  survival: IconTent,
  plant: IconPlant,
  farm: IconPlant,
  phone: IconDeviceMobile,
  device: IconDeviceMobile,
  car: IconCar,
  tool: IconTool,
  repair: IconTool,
  book: IconBook,
  medic: IconFirstAidKit,
  firstaid: IconFirstAidKit,
  brain: IconBrain,
  sales: IconTargetArrow,
  translate: IconLanguage,
  language: IconLanguage,
  target: IconTargetArrow,
  buying: IconShoppingCart,
  cart: IconShoppingCart,
} as const

export function SpecialistIcon({ name, className }: { name?: string; className?: string }) {
  const Icon = ICONS[(name ?? '').toLowerCase() as keyof typeof ICONS] ?? IconSparkles
  return <Icon className={className} />
}
