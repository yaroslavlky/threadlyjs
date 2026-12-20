import { execFileSync } from 'node:child_process'
import process from 'node:process'
import { expect, test } from 'vitest'

const runner = 'benchmarks/workloads/run.mjs'

test.each(['preview', 'svg'])(
  '%s checks real worker output and reports one timing per mode',
  (workload) => {
    const output = execFileSync(
      process.execPath,
      ['--import', '@threadlyjs/compiler/register', runner, workload, '--smoke'],
      { encoding: 'utf8', timeout: 60000 },
    )
    const { files, results, summary } = JSON.parse(output)
    expect(files).toBe(8)
    for (const mode of ['main', 'native', 'threadly', 'piscina']) {
      const [row] = results[mode]
      expect(results[mode]).toHaveLength(1)
      expect(row.batchMs).toBeGreaterThan(0)
      expect(summary[mode].medianBatchMs).toBe(row.batchMs)
      expect(summary[mode].lines).toBeGreaterThan(0)
      if (workload === 'preview') {
        expect(row.idleMs).toBeGreaterThan(0)
        expect(row.responseMs).toBeGreaterThan(0)
        expect(typeof row.duringBuild).toBe('boolean')
        expect(summary[mode].medianResponseMs).toBe(row.responseMs)
      } else {
        expect(row).not.toHaveProperty('responseMs')
      }
    }
  },
  65000,
)

test('rejects invalid sample counts before starting workers', () => {
  expect(() =>
    execFileSync(process.execPath, [runner, 'svg'], {
      env: { ...process.env, THREADLY_BENCH_SAMPLES: '0' },
      stdio: 'pipe',
    }),
  ).toThrow(/positive sample count/)
})
