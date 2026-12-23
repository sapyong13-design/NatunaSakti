module.exports = async function sequence(run, actions, publish, onError, options = {}) {
    for (const [index, row] of run.stages.entries()) {
        if (!actions[index]) row.status = 'skipped';
    }

    const executeIndex = async index => {
        const action = actions[index];
        if (!action) return;
        const row = run.stages[index];
        Object.assign(row, { startedAt: new Date().toISOString(), status: 'running' });
        publish();
        try {
            row.status = await action(row);
        } catch (error) {
            onError(row.key, error);
            row.status = 'failed';
        }
        row.finishedAt = new Date().toISOString();
        publish();
    };

    const waves = Array.isArray(options?.waves) && options.waves.length > 0 ? options.waves : null;
    if (waves) {
        const scheduled = new Set();
        for (const wave of waves) {
            if (!Array.isArray(wave)) continue;
            const activeInWave = [];
            for (const idx of wave) {
                if (!Number.isInteger(idx) || idx < 0 || idx >= run.stages.length) continue;
                if (scheduled.has(idx)) continue;
                scheduled.add(idx);
                if (actions[idx]) activeInWave.push(idx);
            }
            if (activeInWave.length > 0) {
                await Promise.all(activeInWave.map(idx => executeIndex(idx)));
            }
        }
        for (const index of run.stages.keys()) {
            if (scheduled.has(index) || !actions[index]) continue;
            await executeIndex(index);
        }
    } else {
        for (const index of run.stages.keys()) {
            if (!actions[index]) continue;
            await executeIndex(index);
        }
    }

    run.finishedAt = new Date().toISOString();
    publish();
    return run.stages.every(row => row.status === 'ok' || row.status === 'skipped') ? 0 : 1;
};
