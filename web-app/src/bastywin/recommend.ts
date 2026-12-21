import type { HardwareData } from '@/hooks/useHardware'
import type { CatalogModel, Quant } from './types'

/**
 * Hardware-based model advice, following the owner's policy:
 *  - prefer the largest model whose weights + 32K KV cache fit in GPU memory (or unified memory on Apple Silicon)
 *  - inside a model, the highest quantization that still fits; never below Q4
 *  - "bigger but slower": the next model up that only fits by spilling into system RAM (CPU offload; MoE
 *    models keep good speed because only experts go to the CPU)
 *  - on a processor-only machine a mixture-of-experts model that fits in RAM counts as fast (few active weights)
 *  - disk streaming (mmap of a model larger than RAM) is never suggested
 */
export type Fit = 'fast' | 'slow' | 'no'

export type Machine = {
  kind: 'apple' | 'gpu' | 'cpu'
  ramGB: number
  vramGB: number
  gpuName?: string
  /** memory that runs a model at full speed */
  fastGB: number
  /** memory that can hold a model at all (GPU + RAM offload) */
  totalGB: number
}

export type ModelAdvice = {
  model: CatalogModel
  fit: Fit
  quant: Quant
  needGB: number
}

export type Recommendation = {
  machine: Machine
  advice: ModelAdvice[]
  best?: ModelAdvice
  bigger?: ModelAdvice
}

const OVERHEAD_GB = 0.6

export function describeMachine(hw: HardwareData): Machine {
  const ramGB = (hw.total_memory || 0) / 1024
  const apple = hw.os_type === 'macos' && /aarch64|arm64/i.test(hw.cpu?.arch ?? '')
  const discrete = (hw.gpus ?? []).filter((g) => {
    const t = (g as { vulkan_info?: { device_type?: string } }).vulkan_info?.device_type ?? ''
    return g.total_memory > 1024 && !/integrated|cpu|virtual/i.test(t)
  })
  const top = discrete.sort((a, b) => b.total_memory - a.total_memory)[0]
  const vramGB = top ? top.total_memory / 1024 : 0
  if (apple) {
    // macOS lets the GPU wire roughly 70-75 % of unified memory
    return { kind: 'apple', ramGB, vramGB: 0, fastGB: ramGB * 0.7 - 1, totalGB: ramGB * 0.75 - 1 }
  }
  if (top) {
    return {
      kind: 'gpu',
      ramGB,
      vramGB,
      gpuName: top.name,
      fastGB: vramGB - 0.8,
      totalGB: vramGB - 0.8 + Math.max(0, ramGB - 4),
    }
  }
  return { kind: 'cpu', ramGB, vramGB: 0, fastGB: 0, totalGB: ramGB * 0.7 }
}

export function needGB(model: CatalogModel, quant: Quant): number {
  return quant.size / 1e9 + model.kv_gb_32k + OVERHEAD_GB
}

function adviseOne(model: CatalogModel, m: Machine): ModelAdvice {
  const quants = [...model.quants] // catalog order: smallest (Q4) first
  // CPU-only: nothing is "fast"; small models are usable, big ones crawl.
  const fastLimit = m.kind === 'cpu' ? Math.min(m.totalGB, 9.5) : m.fastGB
  // A mixture-of-experts model reads only its active experts per token, so on a processor it runs about as fast
  // as a small dense model: it counts as fast whenever it fits in memory at all.
  const moeOnCpu = model.moe && m.kind === 'cpu'
  const fastQuants = quants.filter((q) => needGB(model, q) <= (moeOnCpu ? m.totalGB : fastLimit))
  if (fastQuants.length) {
    const q = fastQuants[fastQuants.length - 1]
    return { model, fit: 'fast', quant: q, needGB: needGB(model, q) }
  }
  const q4 = quants[0]
  if (needGB(model, q4) <= m.totalGB) return { model, fit: 'slow', quant: q4, needGB: needGB(model, q4) }
  return { model, fit: 'no', quant: q4, needGB: needGB(model, q4) }
}

export function recommend(models: CatalogModel[], hw: HardwareData): Recommendation {
  const machine = describeMachine(hw)
  const advice = [...models].sort((a, b) => b.rank - a.rank).map((mo) => adviseOne(mo, machine))
  const best = advice.find((a) => a.fit === 'fast') ?? advice.filter((a) => a.fit === 'slow').pop()
  const bigger = best
    ? advice.filter((a) => a.fit === 'slow' && a.model.rank > best.model.rank).pop()
    : undefined
  return { machine, advice, best, bigger }
}

export function formatGB(bytesOrGB: number, isBytes = true): string {
  const gb = isBytes ? bytesOrGB / 1e9 : bytesOrGB
  if (gb < 1) {
    const mb = gb * 1000
    return mb >= 10 ? `${mb.toFixed(0)} MB` : `${Math.max(mb, 0.1).toFixed(1)} MB`
  }
  return gb >= 10 ? `${gb.toFixed(0)} GB` : `${gb.toFixed(1)} GB`
}

/** No usable graphics card (and not Apple Silicon): every extra model call costs real seconds here. */
export function isCpuOnly(hw: HardwareData): boolean {
  return (hw.total_memory || 0) > 0 && describeMachine(hw).kind === 'cpu'
}
