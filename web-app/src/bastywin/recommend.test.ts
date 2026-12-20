import { describe, expect, it } from 'vitest'
import { recommend } from './recommend'
import type { CatalogModel } from './types'

const q = (name: string, gb: number) => ({ name, file: name, size: gb * 1e9, sha256: 'x', url: 'u' })
const M = (id: string, rank: number, quants: ReturnType<typeof q>[], kv: number, moe = false): CatalogModel => ({
  id, name: id, rank, tier: '', moe, kv_gb_32k: kv, context: 32768, abliterated: true, source: '',
  description: { en: '', ru: '' }, default_quant: quants[0].name, quants,
})
const CAT = [
  M('e2b', 1, [q('Q4_K', 3.42)], 0.5),
  M('e4b', 2, [q('Q4_K_M', 5.34)], 0.8),
  M('g12', 3, [q('Q4_K', 7.38)], 2),
  M('q27', 5, [q('Q4_K_M', 16.81), q('Q5_K_M', 19.54), q('Q6_K', 22.43), q('Q8_0', 29.05)], 2),
  M('q35', 6, [q('Mix-31G', 30.88), q('Mix-33G', 33.1)], 0.7, true),
]
const hw = (o: { os?: string; arch?: string; ram: number; vram?: number }) => ({
  cpu: { arch: o.arch ?? 'x86_64', core_count: 8, extensions: [], name: 'cpu', usage: 0 },
  gpus: o.vram ? [{ name: 'GPU', total_memory: o.vram * 1024, vendor: 'NVIDIA', uuid: 'u', driver_version: '', nvidia_info: undefined as never, vulkan_info: { device_type: 'DiscreteGpu' } as never, activated: true }] : [],
  os_type: o.os ?? 'windows', os_name: '', total_memory: o.ram * 1024,
}) as never

describe('recommend', () => {
  it('8 GB laptop without GPU -> small model, nothing bigger that fits', () => {
    const r = recommend(CAT, hw({ ram: 8 }))
    expect(r.best?.model.id).toBe('e2b')
  })
  it('16 GB + 8 GB GPU -> E4B fast, 12B as bigger-but-slower', () => {
    const r = recommend(CAT, hw({ ram: 16, vram: 8 }))
    expect(r.best?.model.id).toBe('e4b')
    expect(r.bigger?.model.id).toBe('g12')
  })
  it('24 GB GPU + 64 GB RAM -> 27B fast at higher quant, 35B MoE as bigger', () => {
    const r = recommend(CAT, hw({ ram: 64, vram: 24 }))
    expect(r.best?.model.id).toBe('q27')
    // budget 23.2 GB: Q5_K_M needs 22.1 (fits), Q6_K 25.0 (does not) -> highest that fits
    expect(r.best?.quant.name).toBe('Q5_K_M')
    expect(r.bigger?.model.id).toBe('q35')
  })
  it('Mac 64 GB unified -> 35B MoE fast', () => {
    const r = recommend(CAT, hw({ os: 'macos', arch: 'aarch64', ram: 64 }))
    expect(r.best?.model.id).toBe('q35')
    expect(r.bigger).toBeUndefined()
  })
  it('Mac 16 GB -> 12B... or E4B, never above budget', () => {
    const r = recommend(CAT, hw({ os: 'macos', arch: 'aarch64', ram: 16 }))
    expect(r.best!.needGB).toBeLessThanOrEqual(16 * 0.7 - 1)
  })
  it('128 GB without GPU -> the MoE model counts as fast on the processor', () => {
    const r = recommend(CAT, hw({ ram: 128 }))
    expect(r.best?.model.id).toBe('q35')
    expect(r.best?.fit).toBe('fast')
    expect(r.bigger).toBeUndefined()
  })
  it('32 GB without GPU -> MoE does not fit, a dense model is suggested', () => {
    const r = recommend(CAT, hw({ ram: 32 }))
    expect(r.best?.model.id).not.toBe('q35')
    expect(r.advice.find((a) => a.model.id === 'q35')?.fit).toBe('no')
  })
})
