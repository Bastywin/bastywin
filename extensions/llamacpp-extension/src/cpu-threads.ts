import { getSystemInfo } from '@janhq/tauri-plugin-hardware-api'

/**
 * Bastywin: how many threads llama.cpp uses on a small CPU.
 *
 * llama.cpp's own default is one thread per physical core. On a CPU with only 1-2 physical cores and
 * hyper-threading that leaves half the processor idle: measured 12-21 on a 2-core / 4-thread PC (Gemma 4 E4B,
 * llama.cpp b12359), 4 threads wrote 9.3 tokens/s against 7.0 with 2 (+33%) and read 45.5 against 40.9
 * (+11%). On bigger and hybrid (P/E-core) CPUs published results disagree, so llama.cpp's default stays there.
 * A thread count the person set in the engine settings always wins.
 */
export function autoThreads(physical: number, logical: number): number | undefined {
  if (physical > 0 && physical <= 2 && logical > physical) return logical
  return undefined
}

type ThreadConfig = { threads?: number }

/** The config with the thread count for this machine filled in when the person left it on auto. */
export async function withMachineThreads<T extends ThreadConfig>(config: T): Promise<T> {
  if (typeof config.threads === 'number' && config.threads > 0) return config
  try {
    const physical = (await getSystemInfo())?.cpu?.core_count ?? 0
    const logical = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 0 : 0
    const threads = autoThreads(physical, logical)
    return threads ? { ...config, threads } : config
  } catch {
    return config
  }
}
