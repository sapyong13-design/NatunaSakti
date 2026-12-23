import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, compileScript } from '@vue/compiler-sfc';
import {
    classifyStageDiagnostics,
    summarizeStageMutations,
    computeStageProgress,
    isEisCoreTable,
    isUpstreamSchemaDriftError
} from './syncDiagnostics.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('classifyStageDiagnostics groups errors into actionable buckets', () => {
    const groups = classifyStageDiagnostics([
        { id: '1', kind: 'error', failed: true, table: 'Persiapan', message: "error in your SQL syntax near '672948.sinkronisasi'" },
        { id: '2', kind: 'sja', failed: true, table: 'perkara_pk', error: "Definition mismatch for 'varchar(500)' column" },
        { id: '3', kind: 'sja', failed: true, table: 'jenis_biaya', error: 'HTTP Error 502 gateway timeout' },
        { id: '4', kind: 'sja', failed: true, table: 'ecourt_pengacara', error: "The server, while acting as a gateway or proxy, received an invalid response from the upstream server. - Could not get FIELD information for 'ecourt_pengacara' in the TARGET database" },
        { id: '5', kind: 'mis', failed: false, table: 'perkara', outcome: 'accepted' }
    ]);
    assert.equal(groups.length, 3);
    assert.deepEqual(groups.map(g => g.key), ['vendor_sql', 'upstream_schema_drift', 'network_tunnel']);
    assert.deepEqual(groups[0].tables, ['Persiapan']);
    assert.equal(groups[1].count, 1);
    assert.equal(groups[2].count, 2);
    assert.deepEqual(groups[2].tables, ['jenis_biaya', 'ecourt_pengacara']);
    assert.equal(isEisCoreTable('perkara_proses'), true);
    assert.equal(isEisCoreTable('usulan_kurator'), false);
    assert.equal(isUpstreamSchemaDriftError("Field count not equal for 'perkara_pk' table"), true);
    assert.equal(isUpstreamSchemaDriftError("The server, while acting as a gateway - Could not get FIELD information"), false);
});

test('summarizeStageMutations aggregates SJA inserts/updates/deletes and MIS row growth', () => {
    const sja = summarizeStageMutations({
        key: 'ma',
        tables: [
            { table: 'perkara', inserted: 4, updated: 2, deleted: 0 },
            { table: 'perkara_jadwal_sidang', inserted: 1, updated: 0, deleted: 1 }
        ]
    });
    assert.deepEqual(sja, {
        inserted: 5,
        updated: 2,
        deleted: 1,
        changedTables: 2,
        resetCount: 0,
        hasChanges: true
    });

    const mis = summarizeStageMutations({
        key: 'mis',
        tables: [
            { table: 'perkara_pihak1', before: 100, after: 105, reset: null },
            { table: 'perkara_pk', before: 50, after: 50, reset: 'accepted' }
        ]
    });
    assert.equal(mis.inserted, 5);
    assert.equal(mis.resetCount, 1);
    assert.equal(mis.hasChanges, true);
});

test('computeStageProgress estimates percentage and Indonesian ETA cleanly', () => {
    const startedAt = '2026-12-16T08:00:00.000Z';
    const nowMs = Date.parse(startedAt) + 60000;
    const progress = computeStageProgress(
        { expectedTables: 200, startedAt, finishedAt: null },
        100,
        null,
        nowMs
    );
    assert.equal(progress.expected, 200);
    assert.equal(progress.percent, 50);
    assert.equal(progress.etaText, '~1 mnt lagi');
});

test('SyncMonitorView.vue SFC parses and compiles without errors', async () => {
    const sfcPath = path.resolve(__dirname, '../views/SyncMonitorView.vue');
    const source = await fs.readFile(sfcPath, 'utf8');
    const { descriptor, errors } = parse(source, { filename: 'SyncMonitorView.vue' });
    assert.equal(errors.length, 0);
    const compiled = compileScript(descriptor, { id: 'sync-monitor-view' });
    assert.ok(compiled.content.length > 0);
});
